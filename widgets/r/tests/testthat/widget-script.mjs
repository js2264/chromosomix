// The widget's script (inst/htmlwidgets/chromosomix.js), run in Node against a
// stand-in for the page — elements, frames that record what they are posted,
// htmlwidgets and Shiny — and asked what it sends the frame, and what the grip
// under the frame does to the widget's height. Run by
// test-widget-script.R: `node widget-script.mjs <chromosomix.js>`; it exits
// non-zero, saying which check failed, if one does.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(process.argv[2], 'utf8')

/** What a frame was posted, as a test reads it: a `File` by its name, size and type. */
function recorded(value) {
  if (value instanceof File) return { file: value.name, size: value.size, type: value.type, held: value }
  // Made in this realm, as JSON would have made them: what the script built
  // has its own `Object` and `Array`, which deep equality tells apart.
  if (Array.isArray(value)) return Array.from(value, recorded)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) out[key] = recorded(value[key])
    return out
  }
  return value
}

/** A stand-in for the page's WebSocket to R: what it was sent, and a way to speak for R. */
class Socket {
  static made = []
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    Socket.made.push(this)
  }
  send(text) {
    this.sent.push(JSON.parse(text))
  }
  close() {
    this.readyState = 3
    if (this.onclose) this.onclose()
  }
  /** The server accepted it. */
  open() {
    this.readyState = 1
    if (this.onopen) this.onopen()
  }
  /** A message from R. */
  hear(message) {
    this.onmessage({ data: JSON.stringify(message) })
  }
}

/** A page with the widget's script loaded on it, in Shiny or not. */
function page({ shiny = false } = {}) {
  const listeners = []
  const elements = {}
  const instances = new Map()
  const handlers = {}
  const inputs = {}
  let definition = null

  const node = (tag) => ({
    tagName: tag.toUpperCase(),
    style: {},
    attributes: {},
    hidden: false,
    textContent: '',
    children: [],
    listeners: {},
    setAttribute(key, value) {
      this.attributes[key] = value
    },
    appendChild(child) {
      this.children.push(child)
      return child
    },
    addEventListener(type, listener) {
      ;(this.listeners[type] ??= []).push(listener)
    },
    removeEventListener(type, listener) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((each) => each !== listener)
    },
    /** An event of `type` on this element, as the browser would hand it to each listener. */
    fire(type, event = {}) {
      const handed = { preventDefault() {}, ...event }
      for (const listener of [...(this.listeners[type] ?? [])]) listener(handed)
    },
  })
  const document = {
    createElement(tag) {
      const made = node(tag)
      if (tag === 'iframe') {
        made.sent = []
        made.contentWindow = {
          postMessage(message, origin) {
            made.sent.push({ message: recorded(message), origin })
          },
        }
      }
      return made
    },
    getElementById: (id) => elements[id] ?? null,
  }
  const window = {
    location: { href: 'http://host.example/page/index.html' },
    addEventListener(type, listener) {
      if (type === 'message') listeners.push(listener)
    },
  }
  const Shiny = {
    setInputValue(name, value) {
      inputs[name] = value
    },
    addCustomMessageHandler(type, handler) {
      handlers[type] = handler
    },
  }
  if (shiny) window.Shiny = Shiny
  const HTMLWidgets = {
    shinyMode: shiny,
    widget(def) {
      definition = def
    },
    getInstance: (el) => instances.get(el),
  }
  const timers = []
  vm.runInNewContext(source, {
    window,
    document,
    HTMLWidgets,
    Shiny,
    URL,
    console,
    File,
    atob,
    WebSocket: Socket,
    setTimeout: (callback, wait) => timers.push({ callback, wait }),
  })

  const frameOf = (el) => el.children.find((child) => child.tagName === 'IFRAME')
  const say = (el, data, origin = 'https://chromosomix.app') => {
    const frame = frameOf(el)
    for (const listener of listeners) listener({ source: frame.contentWindow, origin, data })
  }
  return {
    inputs,
    timers,
    /** An output's element, put on the page, and its widget made — or not yet. */
    element(id, { made = true } = {}) {
      const el = {
        id,
        style: {},
        children: [],
        // No layout on this page: a box has no height but the one its style says.
        getBoundingClientRect: () => ({ width: 0, height: 0 }),
        appendChild(child) {
          this.children.push(child)
          return child
        },
        replaceChild(next, old) {
          const at = this.children.indexOf(old)
          assert.ok(at >= 0, 'replaceChild: not a child')
          this.children[at] = next
          // A frame taken off the page has no window any more.
          old.contentWindow = null
          return old
        },
      }
      elements[id] = el
      if (made) instances.set(el, definition.factory(el, 800, 600))
      return el
    },
    make(el) {
      instances.set(el, definition.factory(el, 800, 600))
    },
    widget: (el) => instances.get(el),
    frameOf,
    ready: (el, origin, accepts = ['chromosomix:where', 'chromosomix:navigate', 'chromosomix:add'], adds) =>
      say(
        el,
        { type: 'chromosomix:ready', protocol: 1, version: adds ? '0.22.0' : '0.17.0', accepts, ...(adds ? { adds } : {}) },
        origin,
      ),
    readyWithout: (el) => say(el, { type: 'chromosomix:ready', protocol: 1, version: '0.16.0' }),
    state: (el, state) => say(el, { type: 'chromosomix:state', state }),
    rendered: (el, report) => say(el, { type: 'chromosomix:rendered', report }),
    /** A custom message from a proxy, as Shiny hands it over. */
    proxy: (id, request) => handlers['chromosomix-request']({ id, request }),
    /** What a frame was posted since it was last asked, and from where to where. */
    sent(el) {
      const frame = frameOf(el)
      return frame.sent.splice(0)
    },
  }
}

const messages = (sent) => sent.map((each) => each.message)
const x = (more = {}) => ({
  src: 'https://chromosomix.app/?embed=1#uri=https://d.example/a.cool&view=region&region=IV:1-2',
  files: [],
  title: 'chromosomix',
  base: 'https://chromosomix.app/',
  browser: false,
  requests: [],
  ...more,
})

const checks = []
const check = (name, body) => checks.push([name, body])

check('every value is drawn in a new frame, the notice kept above it and the grip under it', () => {
  const p = page()
  const el = p.element('w')
  const [notice, , foot] = el.children
  assert.equal(foot.children[0].className, 'chromosomix-grip')
  const first = p.frameOf(el)
  p.widget(el).renderValue(x())
  const drawn = p.frameOf(el)
  assert.notEqual(drawn, first)
  assert.equal(drawn.src, 'https://chromosomix.app/?embed=1#uri=https://d.example/a.cool&view=region&region=IV:1-2')
  assert.equal(drawn.style.flex, '1 1 auto')
  // The same value again — a `src` that a frame given it would not load again.
  p.widget(el).renderValue(x())
  const again = p.frameOf(el)
  assert.notEqual(again, drawn)
  assert.equal(again.src, drawn.src)
  assert.deepEqual(el.children, [notice, again, foot])
  assert.equal(el.style.display, 'flex')
  assert.equal(el.style.flexDirection, 'column')
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)), [{ type: 'chromosomix:where' }])
})

check('the origin is the one the frame says it is ready from, unless that is opaque', () => {
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(x())
  p.ready(el, 'https://moved.example')
  assert.deepEqual(p.sent(el).map((each) => each.origin), ['https://moved.example'])
  p.widget(el).renderValue(x())
  p.ready(el, 'null')
  assert.deepEqual(p.sent(el).map((each) => each.origin), ['https://chromosomix.app'])
})

check('a goto is a patch as it is laid on, and patches in a row are one', () => {
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(
    x({
      files: ['https://d.example/a.bw'],
      requests: [
        { type: 'goto', region: 'IV:9-20', region2: null, locus: 'IV:10-20' },
        { type: 'navigate', state: { transform: 'log2', vmax: {}, genomes: ['a', 'b'] } },
        { type: 'add', files: ['https://d.example/b.bw'] },
        { type: 'add', files: ['https://d.example/c.bw'] },
        { type: 'navigate', state: { oe: 'true', transform: null } },
        { type: 'goto', region: 'IV:29-40', region2: 'V:0-10', locus: 'IV:30-40' },
      ],
    }),
  )
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)), [
    { type: 'chromosomix:where' },
    { type: 'chromosomix:add', files: ['https://d.example/a.bw'] },
    {
      type: 'chromosomix:navigate',
      // `{}` is R's NULL, a key taken away; an array is not.
      state: { view: 'region', region: 'IV:9-20', region2: null, focus: null, transform: 'log2', vmax: null, genomes: ['a', 'b'] },
    },
    // Additions are never merged nor dropped.
    { type: 'chromosomix:add', files: ['https://d.example/b.bw'] },
    { type: 'chromosomix:add', files: ['https://d.example/c.bw'] },
    {
      type: 'chromosomix:navigate',
      state: { oe: 'true', transform: null, view: 'region', region: 'IV:29-40', region2: 'V:0-10', focus: null },
    },
  ])

  // From a proxy, after: its keys alone go now, and the frame, reloaded, is
  // sent the two patches as one.
  p.widget(el).ask({ type: 'navigate', state: { transform: 'log10', uri2: 'files/b.cool' } })
  assert.deepEqual(messages(p.sent(el)), [
    { type: 'chromosomix:navigate', state: { transform: 'log10', uri2: 'http://host.example/page/files/b.cool' } },
  ])
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)).slice(-1), [
    {
      type: 'chromosomix:navigate',
      state: {
        oe: 'true',
        transform: 'log10',
        view: 'region',
        region: 'IV:29-40',
        region2: 'V:0-10',
        focus: null,
        uri2: 'http://host.example/page/files/b.cool',
      },
    },
  ])
  assert.equal(messages(p.sent(el)).length, 0)
})

check('a goto places a 1D browser: as it opened, then as the frame says it is', () => {
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(x({ browser: true, requests: [{ type: 'goto', region: 'IV:0-2', locus: 'IV:1-2' }] }))
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)).slice(-1), [{ type: 'chromosomix:navigate', state: { locus: 'IV:1-2' } }])
  p.state(el, { uri: 'https://d.example/a.cool', view: 'region' })
  p.widget(el).ask({ type: 'add', files: ['https://d.example/x.bw'] })
  p.widget(el).ask({ type: 'goto', region: 'IV:2-4', region2: {}, locus: 'IV:3-4' })
  assert.deepEqual(messages(p.sent(el)), [
    { type: 'chromosomix:add', files: ['https://d.example/x.bw'] },
    { type: 'chromosomix:navigate', state: { view: 'region', region: 'IV:2-4', region2: null, focus: null } },
  ])
})

check('a proxy request before its widget is drawn is made after the widget\'s own', () => {
  const p = page({ shiny: true })
  // Before the output is on the page, and once it is but not yet drawn.
  p.proxy('w', { type: 'goto', region: 'IV:4-6', locus: 'IV:5-6' })
  p.proxy('w', { type: 'add', files: ['https://d.example/m.g3d'] })
  const el = p.element('w', { made: false })
  p.proxy('w', { type: 'navigate', state: { oe: 'true' } })
  p.make(el)
  p.proxy('w', { type: 'navigate', state: { vmax: '3' } })
  p.widget(el).renderValue(x({ requests: [{ type: 'navigate', state: { transform: 'log2' } }] }))
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)), [
    { type: 'chromosomix:where' },
    {
      type: 'chromosomix:navigate',
      state: { transform: 'log2', view: 'region', region: 'IV:4-6', region2: null, focus: null },
    },
    { type: 'chromosomix:add', files: ['https://d.example/m.g3d'] },
    { type: 'chromosomix:navigate', state: { oe: 'true', vmax: '3' } },
  ])
  assert.equal(p.inputs.w_version, '0.17.0')
  // Held once: drawn again, the widget has only its new value's.
  p.widget(el).renderValue(x())
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)), [{ type: 'chromosomix:where' }])
})

check('a frame too old to take files says so above the new frame', () => {
  const p = page({ shiny: true })
  const el = p.element('w')
  p.widget(el).renderValue(x({ files: ['https://d.example/a.bw', 'https://d.example/b.bw'] }))
  p.readyWithout(el)
  assert.deepEqual(messages(p.sent(el)), [{ type: 'chromosomix:where' }])
  const notice = el.children[0]
  assert.equal(notice.hidden, false)
  assert.match(notice.textContent, /chromosomix 0\.16\.0\) cannot take files from R, so 2 files were not added/)
  assert.equal(p.inputs.w_notice, notice.textContent)
  p.widget(el).renderValue(x())
  assert.equal(notice.hidden, true)
})

check('the grip under the frame sets the widget\'s height, and Shiny is told it', () => {
  const p = page({ shiny: true })
  const el = p.element('w')
  el.style.height = '600px'
  p.widget(el).renderValue(x())
  const grip = el.children[2].children[0]
  const frame = p.frameOf(el)
  grip.fire('pointerdown', { button: 0, clientY: 100, pointerId: 1 })
  grip.fire('pointermove', { clientY: 250 })
  // The frame lets the pointer through while the grip is dragged, and has it back after.
  assert.equal(frame.style.pointerEvents, 'none')
  assert.equal(el.style.height, '750px')
  grip.fire('pointerup')
  assert.equal(frame.style.pointerEvents, '')
  assert.equal(p.inputs.w_height, 750)
  grip.fire('keydown', { key: 'ArrowUp' })
  assert.equal(el.style.height, '718px')
  assert.equal(p.inputs.w_height, 718)
  // A double click puts back the height R gave it; nothing goes under the viewer's controls.
  grip.fire('dblclick')
  assert.equal(el.style.height, '600px')
  grip.fire('pointerdown', { button: 0, clientY: 900, pointerId: 1 })
  grip.fire('pointermove', { clientY: 0 })
  grip.fire('pointerup')
  assert.equal(el.style.height, '288px')
})

/** An object of ranges as R sends one: a file's name and its bytes, in base64. */
const bytes = (name, text) => ({ name, data: Buffer.from(text, 'utf8').toString('base64') })

check('an object of ranges reaches a frame that takes bytes as a File, in its turn among the addresses', async () => {
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(
    x({
      files: ['https://d.example/a.bw', bytes('peaks.bed', 'II\t10\t20\tp1\t0\t.\n')],
      requests: [{ type: 'add', files: [bytes('loops.bedpe', 'II\t1\t2\tII\t5\t6\n'), 'files/c.bw'] }],
    }),
  )
  p.ready(el, undefined, undefined, ['address', 'file'])
  const sent = messages(p.sent(el))
  assert.equal(sent.length, 3)
  const [first, second] = [sent[1].files, sent[2].files]
  assert.equal(first[0], 'https://d.example/a.bw')
  assert.equal(first[1].file, 'peaks.bed')
  assert.equal(first[1].size, 16)
  assert.equal(await first[1].held.text(), 'II\t10\t20\tp1\t0\t.\n')
  assert.equal(second[0].file, 'loops.bedpe')
  assert.equal(second[1], 'http://host.example/page/files/c.bw')
  assert.equal(el.children[0].hidden, true)
})

check('a frame that takes addresses only is sent those, and says what it left out', () => {
  const p = page({ shiny: true })
  const el = p.element('w')
  p.widget(el).renderValue(x({ files: ['https://d.example/a.bw', bytes('peaks.bed', 'II\t10\t20\n')] }))
  p.ready(el)
  assert.deepEqual(messages(p.sent(el)), [
    { type: 'chromosomix:where' },
    { type: 'chromosomix:add', files: ['https://d.example/a.bw'] },
  ])
  const notice = el.children[0]
  assert.equal(notice.hidden, false)
  assert.match(notice.textContent, /takes files by address only, so 1 object of ranges was not added/)
  assert.equal(p.inputs.w_notice, notice.textContent)
  // An add of objects alone sends nothing, and the count goes on.
  p.widget(el).ask({ type: 'add', files: [bytes('a.bed', 'x'), bytes('b.bed', 'y')] })
  assert.deepEqual(messages(p.sent(el)), [])
  assert.match(notice.textContent, /3 objects of ranges were not added/)
})

check('Shiny reads the state twice: as it is, and as a GRanges', () => {
  const p = page({ shiny: true })
  const el = p.element('w')
  p.widget(el).renderValue(x())
  p.ready(el)
  const state = { uri: 'https://d.example/a.cool', view: 'region', region: 'IV:0-100' }
  p.state(el, state)
  assert.deepEqual(p.inputs.w_state, state)
  assert.deepEqual(p.inputs['w_range:chromosomix.range'], state)
})

check('a console session hears R over its socket, from the request after the last it has', () => {
  Socket.made.length = 0
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(x({ live: { url: 'http://127.0.0.1:9000/live/abc' } }))
  assert.equal(Socket.made.length, 1)
  const socket = Socket.made[0]
  assert.equal(socket.url, 'ws://127.0.0.1:9000/live/abc')
  socket.open()
  assert.deepEqual(socket.sent, [{ type: 'hello', seen: 0 }])
  socket.hear({ type: 'request', seq: 1, request: { type: 'goto', region: 'IV:0-10', locus: 'IV:1-10' } })
  // Held until the frame is ready, then made; the frame's word goes back to R.
  p.ready(el, undefined, undefined, ['address', 'file'])
  assert.deepEqual(messages(p.sent(el)).slice(-1), [
    { type: 'chromosomix:navigate', state: { view: 'region', region: 'IV:0-10', region2: null, focus: null } },
  ])
  assert.deepEqual(socket.sent.slice(-1), [
    {
      type: 'ready',
      version: '0.22.0',
      accepts: ['chromosomix:where', 'chromosomix:navigate', 'chromosomix:add'],
      adds: ['address', 'file'],
    },
  ])
  p.state(el, { uri: 'https://d.example/a.cool', view: 'region', region: 'IV:0-10' })
  p.rendered(el, { seq: 1, status: 'drawn', maps: [] })
  assert.deepEqual(socket.sent.slice(-2), [
    { type: 'state', state: { uri: 'https://d.example/a.cool', view: 'region', region: 'IV:0-10' } },
    { type: 'rendered', report: { seq: 1, status: 'drawn', maps: [] } },
  ])
  // A request heard twice — once again after a reconnect — is made once.
  socket.hear({ type: 'request', seq: 1, request: { type: 'navigate', state: { oe: true } } })
  socket.hear({ type: 'request', seq: 2, request: { type: 'navigate', state: { transform: 'log2' } } })
  assert.deepEqual(messages(p.sent(el)), [{ type: 'chromosomix:navigate', state: { transform: 'log2' } }])
  // Dropped once open, it connects again, and says the last it has.
  socket.close()
  assert.equal(p.timers.length, 1)
  p.timers[0].callback()
  assert.equal(Socket.made.length, 2)
  Socket.made[1].open()
  assert.deepEqual(Socket.made[1].sent[0], { type: 'hello', seen: 2 })
})

check('a socket R refuses at once is left closed', () => {
  Socket.made.length = 0
  const p = page()
  const el = p.element('w')
  p.widget(el).renderValue(x({ live: { url: 'http://127.0.0.1:9000/live/abc' } }))
  Socket.made[0].close()
  assert.equal(p.timers.length, 0)
})

let failed = 0
for (const [name, body] of checks) {
  try {
    await body()
    console.log(`ok - ${name}`)
  } catch (error) {
    failed += 1
    console.log(`not ok - ${name}\n${error.stack}`)
  }
}
process.exit(failed === 0 ? 0 : 1)
