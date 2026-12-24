import assert from 'node:assert/strict'
import { existsSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import {
  loadApp,
  project,
  record,
  recordIds,
  setValue,
  tempFolder,
  withRecords
} from './support/app.mjs'

const [storage, saving, history] = await loadApp(
  '/src/main/storage.ts',
  '/src/renderer/src/lib/saving.ts',
  '/src/renderer/src/lib/history.ts'
)
const root = tempFolder()

/** Stands in for the preload bridge, talking to the real storage code. */
const api = { getProject: storage.getProject, saveProject: storage.saveProject }
globalThis.window = { api: { ...api } }

let count = 0
/** A document on disk, open in a window. */
async function open(...names) {
  const id = `doc-${++count}`
  const folder = join(root, id)
  const path = join(folder, 'Doc.crow')
  await fs.mkdir(path, { recursive: true })
  await storage.writeProjectAt(path, project(id, ...names))
  storage.registerProjectDir(id, path)
  const client = new QueryClient()
  client.setQueryData(['project', id], await saving.loadProject(client, id))
  const cached = () => client.getQueryData(['project', id])
  const edit = (fn) => {
    history.recordChange(id, cached())
    saving.commitProject(client, id, fn(cached()))
  }
  return { id, folder, path, client, cached, edit }
}

const add = (name) => (p) => withRecords(p, (records) => [...records, record(name)])
const onDisk = (path) => storage.readProjectAt(path)
/** What the CLI does: read the file, change it, replace it. */
const outside = async (path, fn) => storage.writeProjectAt(path, fn(await onDisk(path)))
const leftovers = async (dir) => (await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))

test('an edit reaches the disk', async () => {
  const doc = await open('a')
  doc.edit(add('b'))
  assert.equal(await saving.flushPendingSaves(), null)
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['a', 'b'])
})

test('a document renamed while open keeps saving into the same document', async () => {
  const doc = await open('a')
  const moved = []
  storage.setMovedListener((id, dir) => moved.push([id, dir]))
  const to = join(doc.folder, 'Renamed.crow')
  await fs.rename(doc.path, to)
  doc.edit(add('b'))
  assert.equal(await saving.flushPendingSaves(), null)
  assert.deepEqual(recordIds(await onDisk(to)), ['a', 'b'])
  assert.deepEqual(moved, [[doc.id, to]])
  assert.equal(existsSync(doc.path), false)
})

test(
  'a document moved to another folder is followed',
  { skip: process.platform !== 'darwin' && 'macOS only' },
  async () => {
    const doc = await open('a')
    const to = join(doc.folder, 'elsewhere', 'Doc.crow')
    await fs.mkdir(join(doc.folder, 'elsewhere'))
    await fs.rename(doc.path, to)
    doc.edit(add('b'))
    assert.equal(await saving.flushPendingSaves(), null)
    assert.deepEqual(recordIds(await onDisk(to)), ['a', 'b'])
  }
)

test('media added after a rename goes into the document, not a new folder', async () => {
  const doc = await open('a')
  const to = join(doc.folder, 'Renamed.crow')
  await fs.rename(doc.path, to)
  const dir = await storage.mediaDir(doc.id, 'images')
  assert.equal(existsSync(join(to, 'images')), true)
  assert.equal(dir.endsWith(join('Renamed.crow', 'images')), true)
  assert.equal(existsSync(doc.path), false)
})

test('a deleted document fails out loud and keeps the edit', async () => {
  const doc = await open('a')
  await fs.rm(doc.path, { recursive: true })
  doc.edit(add('b'))
  assert.match(await saving.flushPendingSaves(), /can’t be found/)
  assert.match(saving.saveError(doc.id), /can’t be found/)
  assert.equal(existsSync(doc.path), false)

  // Put back (undo in Finder, a disk plugged back in), the edit goes through.
  await fs.mkdir(doc.path)
  await storage.writeProjectAt(doc.path, project(doc.id, 'a'))
  assert.equal(await saving.flushPendingSaves(), null)
  assert.equal(saving.saveError(doc.id), null)
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['a', 'b'])
})

test('an outside change during an unsaved edit is merged, not overwritten', async () => {
  const doc = await open('a')
  doc.edit(add('from-app'))
  await outside(doc.path, add('from-cli'))
  assert.equal(await saving.flushPendingSaves(), null)
  assert.deepEqual(recordIds(await onDisk(doc.path)).sort(), ['a', 'from-app', 'from-cli'])
  assert.deepEqual(recordIds(doc.cached()).sort(), ['a', 'from-app', 'from-cli'])
  assert.equal(history.historySnapshot(doc.id), '1:0')
})

/** Undo or redo the way the app does it. */
const step = (doc, take) => {
  const restored = take(doc.id, doc.cached())
  if (restored) saving.commitProject(doc.client, doc.id, restored)
  return restored
}
const noteOf = (doc, id) =>
  doc.cached().tables[0].records.find((r) => r.id === id)?.values.note
const pickUp = async (doc) => {
  saving.reloadProjects(doc.client)
  assert.equal(await saving.flushPendingSaves(), null)
}

test('undo and redo take back my edits and leave outside ones alone', async () => {
  const doc = await open('a', 'b')
  doc.edit((p) => setValue(p, 'a', 'note', 'first'))
  await saving.flushPendingSaves()
  await outside(doc.path, add('from-cli'))
  await pickUp(doc)
  await outside(doc.path, (p) => setValue(p, 'b', 'note', 'cli'))
  await pickUp(doc)
  doc.edit((p) => setValue(p, 'a', 'note', 'second'))
  await saving.flushPendingSaves()
  await outside(doc.path, add('from-cli-2'))
  await pickUp(doc)

  const check = (note) => {
    assert.equal(noteOf(doc, 'a'), note)
    assert.equal(noteOf(doc, 'b'), 'cli')
    assert.deepEqual(recordIds(doc.cached()), ['a', 'b', 'from-cli', 'from-cli-2'])
  }
  check('second')
  step(doc, history.undoSnapshot)
  check('first')
  step(doc, history.undoSnapshot)
  check(undefined)
  assert.equal(step(doc, history.undoSnapshot), undefined)
  step(doc, history.redoSnapshot)
  check('first')
  step(doc, history.redoSnapshot)
  check('second')
  await saving.flushPendingSaves()
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['a', 'b', 'from-cli', 'from-cli-2'])
})

test('a record deleted here comes back with undo after an outside change', async () => {
  const doc = await open('a', 'b')
  doc.edit((p) => withRecords(p, (records) => records.filter((r) => r.id !== 'a')))
  await saving.flushPendingSaves()
  await outside(doc.path, add('from-cli'))
  await pickUp(doc)
  step(doc, history.undoSnapshot)
  assert.deepEqual(recordIds(doc.cached()), ['a', 'b', 'from-cli'])
})

test('undo skips a step whose record was deleted outside', async () => {
  const doc = await open('a', 'b')
  doc.edit((p) => setValue(p, 'b', 'note', 'mine'))
  doc.edit((p) => setValue(p, 'a', 'note', 'mine'))
  await saving.flushPendingSaves()
  await outside(doc.path, (p) => withRecords(p, (rs) => rs.filter((r) => r.id !== 'a')))
  await pickUp(doc)
  step(doc, history.undoSnapshot)
  assert.deepEqual(recordIds(doc.cached()), ['b'])
  assert.equal(noteOf(doc, 'b'), undefined)
})

test('an edit made while a merging save is in flight is not lost', async () => {
  const doc = await open('a')
  doc.edit(add('first'))
  await outside(doc.path, add('from-cli'))
  let edited = false
  window.api.saveProject = async (p) => {
    const result = await api.saveProject(p)
    if (!edited) {
      edited = true
      doc.edit(add('second'))
    }
    return result
  }
  assert.equal(await saving.flushPendingSaves(), null)
  window.api.saveProject = api.saveProject
  const expected = ['a', 'first', 'from-cli', 'second']
  assert.deepEqual(recordIds(await onDisk(doc.path)).sort(), expected)
  assert.deepEqual(recordIds(doc.cached()).sort(), expected)
})

test('an outside change is picked up without dropping an edit made meanwhile', async () => {
  const doc = await open('a', 'b')
  await outside(doc.path, (p) => setValue(p, 'a', 'note', 'cli'))
  assert.equal(await storage.changedOutside(doc.id), true)
  window.api.getProject = async (id) => {
    const result = await api.getProject(id)
    doc.edit((p) => setValue(p, 'b', 'note', 'app'))
    return result
  }
  saving.reloadProjects(doc.client)
  await new Promise((done) => setTimeout(done, 50))
  window.api.getProject = api.getProject
  assert.equal(await saving.flushPendingSaves(), null)
  for (const p of [doc.cached(), await onDisk(doc.path)]) {
    const [a, b] = p.tables[0].records
    assert.equal(a.values.note, 'cli')
    assert.equal(b.values.note, 'app')
  }
  assert.equal(await storage.changedOutside(doc.id), false)
})

test('our own saves are not mistaken for outside changes, and keep undo', async () => {
  const doc = await open('a')
  doc.edit(add('b'))
  await saving.flushPendingSaves()
  assert.equal(await storage.changedOutside(doc.id), false)
  saving.reloadProjects(doc.client)
  await saving.flushPendingSaves()
  assert.equal(history.historySnapshot(doc.id), '1:0')
})

test('overlapping writes never leave a broken file behind', async () => {
  const doc = await open('a')
  const names = Array.from({ length: 4000 }, (_, i) => `row${i}`)
  const versions = [project(doc.id, ...names), project(doc.id, ...names.slice(0, 2500))]
  for (let i = 0; i < 10; i++) {
    await Promise.all(versions.map((p) => storage.writeProjectAt(doc.path, p)))
    await onDisk(doc.path) // throws if it isn't readable
  }
  assert.deepEqual(await leftovers(doc.path), [])
})

test('an unreadable file is kept aside rather than lost', async () => {
  const doc = await open('a')
  await fs.writeFile(join(doc.path, 'data.json'), '{ "half": ')
  doc.edit(add('b'))
  assert.equal(await saving.flushPendingSaves(), null)
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['a', 'b'])
  assert.equal(await fs.readFile(join(doc.path, 'data.unreadable.json'), 'utf-8'), '{ "half": ')
})

test('replacing a document keeps the old one if the new one can’t be put in place', async () => {
  const doc = await open('old')
  await assert.rejects(storage.moveIntoPlace(join(doc.folder, 'missing'), doc.path))
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['old'])

  const staging = storage.stagingPath(doc.path)
  await fs.mkdir(staging)
  await storage.writeProjectAt(staging, project(doc.id, 'new'))
  await storage.moveIntoPlace(staging, doc.path)
  assert.deepEqual(recordIds(await onDisk(doc.path)), ['new'])
  assert.deepEqual(await fs.readdir(doc.folder), ['Doc.crow'])
})

test('the sweep removes old unreferenced media and abandoned writes only', async () => {
  const doc = await open('a')
  const images = await storage.mediaDir(doc.id, 'images')
  const old = new Date(Date.now() - 120_000)
  for (const name of ['used.png', 'unused.png']) {
    await fs.writeFile(join(images, name), 'x')
    await fs.utimes(join(images, name), old, old)
  }
  await fs.writeFile(join(images, 'recent.png'), 'x')
  await fs.writeFile(join(doc.path, 'data.json.dead.tmp'), 'x')
  await fs.utimes(join(doc.path, 'data.json.dead.tmp'), old, old)
  doc.edit((p) => setValue(p, 'a', 'note', `app-image:///${doc.id}/used.png`))
  await saving.flushPendingSaves()
  await storage.sweepUnreferencedMedia(doc.path)
  assert.deepEqual((await fs.readdir(images)).sort(), ['recent.png', 'used.png'])
  assert.deepEqual(await leftovers(doc.path), [])
})

test('releasing a document clears pending retry state and undo history on in-place switch', async () => {
  const doc = await open('a')
  await fs.rm(doc.path, { recursive: true })
  doc.edit(add('b'))
  assert.match(await saving.flushPendingSaves(), /can’t be found/)
  assert.equal(history.historySnapshot(doc.id), '1:0')

  saving.releaseDocument(doc.id)
  history.clearHistory(doc.id)

  assert.equal(saving.saveError(doc.id), null)
  assert.equal(history.historySnapshot(doc.id), '0:0')
  assert.equal(await saving.flushPendingSaves(), null)
})
