import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadApp, project, tempFolder } from './support/app.mjs'

const root = tempFolder()
process.env.CROW_TEST_USER_DATA = root
// The built app is CommonJS, and window.ts finds its files from there.
globalThis.__dirname = join(import.meta.dirname, '../src/main')

const [documents, storage, { BrowserWindow }] = await loadApp(
  '/src/main/documents.ts',
  '/src/main/storage.ts',
  '/tests/support/electron.mjs'
)
documents.registerDocumentIpc()

const open = () => new BrowserWindow()
// Documents and the folders of recent ones are watched until they're let go.
after(async () => {
  for (const win of BrowserWindow.all) {
    win.onFlush = async () => null
    win.close()
  }
  await new Promise((resolve) => setTimeout(resolve, 100))
  documents.clearRecentDocuments()
})

async function document(name, id = name) {
  const path = join(root, `${name}.crow`)
  await fs.mkdir(path, { recursive: true })
  await storage.writeProjectAt(path, project(id, 'row'))
  return path
}

test('an edit made while the next document loads is saved before the switch', async () => {
  const [a, b] = [await document('edit-a'), await document('edit-b')]
  const win = open()
  await documents.switchDocument(win, a)

  // Whether the next document had been read by the time of the last flush.
  const loaded = []
  win.onFlush = async () => {
    loaded.push(storage.isProjectOpen('edit-b'))
    assert.ok(storage.isProjectOpen('edit-a'), 'the old document can still be saved')
    return null
  }
  const result = await documents.switchDocument(win, b)
  assert.equal(result.status, 'switched')
  assert.equal(loaded.at(-1), true)
  assert.ok(!storage.isProjectOpen('edit-a'))
})

test('a switch that is called off leaves the old document open and the new one closed', async () => {
  const [a, b] = [await document('stay-a'), await document('stay-b')]
  const win = open()
  await documents.switchDocument(win, a)
  win.onFlush = async () => 'The disk is full.' // and the user picks Keep Open
  assert.deepEqual(await documents.switchDocument(win, b), { status: 'cancelled' })
  assert.equal(documents.getDocumentPath('stay-a'), a)
  assert.ok(!storage.isProjectOpen('stay-b'))
})

test('a document being switched to is not opened a second time', async () => {
  const path = await document('twice')
  const [one, two] = [open(), open()]
  const before = BrowserWindow.all.length
  const first = documents.switchDocument(one, path)
  await new Promise((resolve) => setImmediate(resolve)) // it's under way
  const [result, , other] = await Promise.all([
    first,
    documents.openDocument(path),
    documents.switchDocument(two, path)
  ])
  assert.equal(result.status, 'switched')
  assert.deepEqual(other, { status: 'focused-other' })
  assert.equal(BrowserWindow.all.length, before)
  // The window that has it still does: closing it is what lets it go.
  assert.ok(storage.isProjectOpen('twice'))
  one.close()
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.ok(!storage.isProjectOpen('twice'))
})

test('a document being opened in its own window is not switched to as well', async () => {
  const path = await document('opened')
  const win = open()
  const before = BrowserWindow.all.length
  const [, result] = await Promise.all([
    documents.openDocument(path),
    documents.switchDocument(win, path)
  ])
  assert.deepEqual(result, { status: 'focused-other' })
  assert.equal(BrowserWindow.all.length, before + 1)
})

test('two copies of a document opened at once get an id each', async () => {
  const [a, b] = [await document('copy-a', 'copied'), await document('copy-b', 'copied')]
  const results = await Promise.all([
    documents.switchDocument(open(), a),
    documents.switchDocument(open(), b)
  ])
  assert.deepEqual(results.map((r) => r.status), ['switched', 'switched'])
  assert.notEqual(results[0].id, results[1].id)
})

test('a document taken off the recent list stays on disk, and clearing takes them all', async () => {
  documents.clearRecentDocuments()
  const paths = [await document('recent-a'), await document('recent-b'), await document('recent-c')]
  for (const path of paths) await documents.switchDocument(open(), path)
  const listed = () => documents.getRecentDocuments().map((doc) => doc.path)
  assert.deepEqual(listed(), paths.toReversed())

  documents.forgetRecentDocument(paths[1])
  assert.deepEqual(listed(), [paths[2], paths[0]])

  documents.clearRecentDocuments()
  assert.deepEqual(listed(), [])
  for (const path of paths) await fs.access(path)
})
