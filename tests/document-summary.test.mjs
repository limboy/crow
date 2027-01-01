import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadApp, project, tempFolder } from './support/app.mjs'

const root = tempFolder()
const [{ readDocumentSummary }, storage] = await loadApp(
  '/src/main/documentSummary.ts',
  '/src/main/storage.ts'
)

test('a summary counts the records of every table', async () => {
  const path = join(root, 'tables.crow')
  await fs.mkdir(path)
  const source = project('p', 'a', 'b')
  const [table] = source.tables
  await storage.writeProjectAt(path, { ...source, tables: [table, { ...table, id: 'other' }] })
  assert.deepEqual(await readDocumentSummary(path), {
    updatedAt: source.updatedAt,
    tableCount: 2,
    recordCount: 4
  })
})

test('a document is read again once it changes, and an unreadable one gives null', async () => {
  const path = join(root, 'doc.crow')
  await fs.mkdir(path)
  assert.equal(await readDocumentSummary(path), null)
  await storage.writeProjectAt(path, project('p', 'a'))
  const first = await readDocumentSummary(path)
  assert.equal(first.recordCount, 1)
  assert.equal(await readDocumentSummary(path), first)
  await storage.writeProjectAt(path, project('p', 'a', 'b'))
  assert.equal((await readDocumentSummary(path)).recordCount, 2)
  await fs.writeFile(join(path, 'data.json'), 'not json')
  assert.equal(await readDocumentSummary(path), null)
})
