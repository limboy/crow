import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadApp, project, setValue, tempFolder } from './support/app.mjs'

const root = tempFolder()
const [{ readDocumentSummary, summarizeProject }, storage] = await loadApp(
  '/src/main/documentSummary.ts',
  '/src/main/storage.ts'
)

test('a summary leaves out empty columns and records, and counts every table', () => {
  let source = project('p', 'a', 'b', 'c', 'd', 'e')
  source = setValue(source, 'a', 'name', '  ')
  source = setValue(source, 'b', 'tags', ['x'])
  const [table] = source.tables
  const summary = summarizeProject({ ...source, tables: [table, { ...table, id: 'other' }] })
  assert.deepEqual(summary.fields.map((f) => f.id), ['name', 'tags'])
  assert.deepEqual(summary.rows, [['b', ['x']], ['c', undefined], ['d', undefined], ['e', undefined]])
  assert.equal(summary.recordCount, 10)
  assert.equal(summary.tableCount, 2)
})

test('a summary follows the first grid’s hidden fields and order', () => {
  const source = setValue(project('p', 'a'), 'a', 'note', 'x'.repeat(1000))
  const config = source.tables[0].views[0].config
  config.fieldOrder = ['note', 'name']
  const both = summarizeProject(source)
  assert.deepEqual(both.fields.map((f) => f.id), ['note', 'name'])
  assert.equal(both.rows[0][0].length, 120)
  config.hiddenFieldIds = ['note']
  assert.deepEqual(summarizeProject(source).fields.map((f) => f.id), ['name'])
})

test('an empty table still shows its columns, and a project may have no tables', () => {
  const empty = summarizeProject(project('p'))
  assert.deepEqual(empty.fields.map((f) => f.id), ['name', 'note', 'tags'])
  assert.deepEqual(empty.rows, [])
  assert.deepEqual(summarizeProject({ ...project('p'), tables: [] }).fields, [])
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

test('a summary shows the records the first grid does, in its order', () => {
  const source = project('p', 'a', 'b', 'c')
  const config = source.tables[0].views[0].config
  config.filters = [{ id: 'f', fieldId: 'name', operator: 'isNot', value: 'b' }]
  config.sorts = [{ fieldId: 'name', direction: 'desc' }]
  const summary = summarizeProject(source)
  assert.deepEqual(summary.rows, [['c'], ['a']])
  assert.equal(summary.recordCount, 3)
})

test('a summary can go by a formula and by today', () => {
  let source = project('p', 'a', 'b', 'c')
  const [table] = source.tables
  table.fields.push(
    { id: 'due', name: 'Due', type: 'date' },
    { id: 'loud', name: 'Loud', type: 'formula', formula: 'CONCAT({Name}, "!")' }
  )
  source = setValue(setValue(source, 'a', 'due', '2026-05-01'), 'b', 'due', '2026-05-02')
  const config = source.tables[0].views[0].config
  config.filters = [{ id: 'f', fieldId: 'due', operator: 'is', value: 'today' }]
  assert.deepEqual(summarizeProject(source, '2026-05-01').rows, [['a', '2026-05-01']])
  assert.deepEqual(summarizeProject(source, '2026-05-02').rows, [['b', '2026-05-02']])
  config.filters = [{ id: 'f', fieldId: 'loud', operator: 'is', value: 'c!' }]
  assert.deepEqual(summarizeProject(source).rows, [['c']])
})
