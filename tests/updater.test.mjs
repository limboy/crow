import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadApp, tempFolder } from './support/app.mjs'

const dir = tempFolder()
process.env.CROW_TEST_USER_DATA = dir
globalThis.__dirname = import.meta.dirname // the main process is built as CommonJS

const [updater, { BrowserWindow }, { autoUpdater }, { releaseNotesOf }, { noteElements }] =
  await loadApp(
    '/src/main/updater.ts',
    '/tests/support/electron.mjs',
    '/tests/support/electron-updater.mjs',
    '/src/main/releaseNotes.ts',
    '/src/renderer/src/update/noteElements.ts'
  )

const version = (version, note = `<p>New in ${version}</p>`) => ({
  version,
  releaseNotes: [{ version, note }]
})

const updateWindow = () =>
  BrowserWindow.getAllWindows().find((win) => win.url?.endsWith('update.html'))
const shown = () => updateWindow()?.sent.filter(([channel]) => channel === 'update:state').at(-1)?.[1]
const nextTurn = () => new Promise((resolve) => setImmediate(resolve))

let app
let errors
beforeEach(() => {
  app = new BrowserWindow()
  errors = console.error
  console.error = () => {}
})

// The updater's state is the module's own, so each test leaves it at rest: a
// version that's ready is skipped, and then forgotten.
afterEach(() => {
  console.error = errors
  updater.skipUpdate()
  rmSync(join(dir, 'updater.json'), { force: true })
  for (const win of BrowserWindow.getAllWindows()) win.close()
  Object.assign(autoUpdater, { available: null, checks: 0, downloads: [], installs: 0 })
  autoUpdater.download = async () => {}
})

test('a background check downloads quietly and then offers the version', async () => {
  autoUpdater.available = version('1.1.0')
  await updater.checkForUpdates(false)
  assert.equal(updater.getReadyUpdateVersion(), '1.1.0')
  assert.deepEqual(app.sent, [['updater:ready', '1.1.0']])
  assert.equal(updateWindow(), undefined)
})

test('a background check that finds nothing, or fails, says nothing', async () => {
  await updater.checkForUpdates(false)
  autoUpdater.available = new Error('offline')
  await updater.checkForUpdates(false)
  autoUpdater.available = version('1.1.0')
  autoUpdater.download = async () => { throw new Error('cut off') }
  await updater.checkForUpdates(false)
  assert.equal(updater.getReadyUpdateVersion(), null)
  assert.deepEqual(app.sent, [])
  assert.equal(updateWindow(), undefined)
})

test('a skipped version is not fetched again, but a newer one is', async () => {
  autoUpdater.available = version('1.1.0')
  await updater.checkForUpdates(false)
  updater.skipUpdate()
  assert.deepEqual(app.sent.at(-1), ['updater:ready', null])

  await updater.checkForUpdates(false)
  assert.deepEqual(autoUpdater.downloads, ['1.1.0'])
  assert.equal(updater.getReadyUpdateVersion(), null)

  autoUpdater.available = version('1.2.0')
  await updater.checkForUpdates(false)
  assert.equal(updater.getReadyUpdateVersion(), '1.2.0')
})

test('checking by hand brings a skipped version back', async () => {
  autoUpdater.available = version('1.1.0')
  await updater.checkForUpdates(false)
  updater.skipUpdate()
  await updater.checkForUpdatesManually()
  assert.equal(shown().phase, 'ready')
  assert.deepEqual(shown().notes, [{ version: '1.1.0', html: '<p>New in 1.1.0</p>' }])
})

test('checking by hand reports every outcome in the window', async () => {
  await updater.checkForUpdatesManually()
  assert.deepEqual(shown(), { phase: 'latest' })
  autoUpdater.available = new Error('offline')
  await updater.checkForUpdatesManually()
  assert.deepEqual(shown(), { phase: 'error', message: 'offline' })
  assert.equal(BrowserWindow.getAllWindows().filter((win) => win.url).length, 1)
})

test('a check by hand during a background one downloads only once', async () => {
  autoUpdater.available = version('1.1.0')
  await Promise.all([updater.checkForUpdates(false), updater.checkForUpdatesManually()])
  await nextTurn()
  assert.deepEqual(autoUpdater.downloads, ['1.1.0'])
  assert.equal(updater.getReadyUpdateVersion(), '1.1.0')
})

test('a version that is ready stays on offer when a later check fails', async () => {
  autoUpdater.available = version('1.1.0')
  await updater.checkForUpdates(false)
  autoUpdater.available = new Error('offline')
  await updater.checkForUpdates(false)
  assert.equal(updater.getReadyUpdateVersion(), '1.1.0')
})

test('only a downloaded version can be installed', async () => {
  await updater.installReadyUpdate()
  assert.equal(autoUpdater.installs, 0)
})

test('release notes cover every version that has some', () => {
  assert.deepEqual(
    releaseNotesOf({
      version: '1.2.0',
      releaseNotes: [
        { version: '1.2.0', note: '<p>Two</p>\n' },
        { version: '1.1.1', note: '' },
        { version: '1.1.0', note: null }
      ]
    }),
    [{ version: '1.2.0', html: '<p>Two</p>' }]
  )
  assert.deepEqual(releaseNotesOf({ version: '1.2.0', releaseNotes: 'Two' }), [
    { version: '1.2.0', html: 'Two' }
  ])
  assert.deepEqual(releaseNotesOf({ version: '1.2.0', releaseNotes: null }), [])
})

test('release notes keep their text and lose everything else', () => {
  const text = (textContent) => ({ nodeType: 3, nodeName: '#text', textContent, childNodes: [] })
  const el = (nodeName, attributes, ...childNodes) => ({
    nodeType: 1,
    nodeName,
    textContent: '',
    childNodes,
    getAttribute: (name) => attributes[name] ?? null
  })
  const html = (...nodes) => renderToStaticMarkup(createElement('div', null, ...noteElements(nodes)))

  assert.equal(html(el('LI', { onclick: 'x()', style: 'top:0' }, text('a'))), '<div><li>a</li></div>')
  assert.equal(html(el('SCRIPT', {}, text('x()'))), '<div></div>')
  assert.equal(html(el('IMG', { src: 'https://e.com/i.png', onerror: 'x()' })), '<div></div>')
  assert.equal(html(el('SPAN', {}, el('B', {}, text('a')))), '<div><b>a</b></div>')
  assert.equal(html(el('A', { href: 'javascript:x()' }, text('a'))), '<div>a</div>')
  assert.equal(html(el('A', { href: 'file:///Applications' }, text('a'))), '<div>a</div>')
  assert.equal(
    html(el('A', { href: 'https://e.com/' }, text('a'))),
    '<div><a href="https://e.com/" target="_blank" rel="noreferrer">a</a></div>'
  )
})
