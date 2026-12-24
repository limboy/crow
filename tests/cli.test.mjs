import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { build } from 'vite'
import { tempFolder } from './support/app.mjs'

const run = promisify(execFile)
const root = tempFolder()
const source = resolve('cli/crow.mjs')

async function crowAt(script, ...args) {
  const { stdout } = await run(process.execPath, [
    script,
    ...args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
  ])
  return JSON.parse(stdout)
}
const crow = (...args) => crowAt(source, ...args)
const failure = async (...args) =>
  JSON.parse((await crow(...args).then(() => assert.fail('should fail'), (e) => e)).stderr).error

let count = 0
/** Tasks, each owned by one person. */
async function tasks() {
  const path = join(root, `Tasks ${++count}.crow`)
  await crow('create-project', path, '--table', 'People', '--fields', [{ name: 'Name', type: 'text' }])
  await crow('create-table', path, 'Tasks', '--fields', [
    { name: 'Title', type: 'text' },
    { name: 'Status', type: 'select', choices: ['Todo'] },
    { name: 'Owner', type: 'relation', linkTable: 'People', multiple: false }
  ])
  await crow('add-record', path, [{ Name: 'Ada' }, { Name: 'Grace' }], '--table', 'People')
  const { created } = await crow(
    'add-record',
    path,
    [{ Title: 'One', Status: 'Todo', Owner: 'Ada' }, { Title: 'Two', Status: 'New' }],
    '--table',
    'Tasks'
  )
  return { path, one: created[0], two: created[1] }
}
const people = async (path) => {
  const { records } = await crow('list-records', path, '--table', 'People')
  return Object.fromEntries(records.map((r) => [r.values.Name, r.values.Tasks ?? []]))
}

test('records are written and read back by name', async () => {
  const { one, two } = await tasks()
  assert.deepEqual(one.values, { Title: 'One', Status: 'Todo', Owner: ['Ada'] })
  assert.deepEqual(two.values, { Title: 'Two', Status: 'New' })
})

test('links are kept on both ends through adding, changing and deleting', async () => {
  const { path, one } = await tasks()
  assert.deepEqual(await people(path), { Ada: ['One'], Grace: [] })
  const moved = await crow('update-record', path, one.id, { Owner: 'Grace' }, '--table', 'Tasks')
  assert.deepEqual(moved.values.Owner, ['Grace'])
  assert.deepEqual(await people(path), { Ada: [], Grace: ['One'] })
  const { deleted } = await crow('delete-record', path, one.id, '--table', 'Tasks')
  assert.equal(deleted.values.Title, 'One')
  assert.deepEqual(await people(path), { Ada: [], Grace: [] })
})

test('deleting a relation field, or its table, takes the paired field with it', async () => {
  const { path } = await tasks()
  const names = async (table) =>
    (await crow('schema', path, '--table', table)).tables[0].fields.map((f) => f.name)
  assert.deepEqual(await names('People'), ['Name', 'Tasks'])
  await crow('delete-field', path, 'Owner', '--table', 'Tasks')
  assert.deepEqual(await names('People'), ['Name'])
  await crow('add-field', path, 'Owner', 'relation', '--link-table', 'People', '--table', 'Tasks')
  assert.deepEqual(await names('People'), ['Name', 'Tasks'])
  await crow('delete-table', path, 'Tasks', '--yes')
  assert.deepEqual(await names('People'), ['Name'])
})

test('a table can link to itself', async () => {
  const { path, two } = await tasks()
  const args = ['--table', 'Tasks']
  await crow('add-field', path, 'Parent', 'relation', '--link-table', 'Tasks', '--single', ...args)
  await crow('update-record', path, two.id, { Parent: 'One' }, ...args)
  const { records } = await crow('list-records', path, ...args)
  assert.deepEqual(records[1].values.Parent, ['One'])
  assert.deepEqual(records[0].values['Tasks'], ['Two'])
})

test('deleting a field clears it from every view', async () => {
  const { path } = await tasks()
  const file = join(path, 'data.json')
  const project = JSON.parse(await fs.readFile(file, 'utf-8'))
  const table = project.tables[1]
  const status = table.fields[1].id
  Object.assign(table.views[0].config, {
    groupByFieldId: status,
    columnWidths: { [status]: 200 },
    filters: [{ id: 'f', fieldId: status, operator: 'isEmpty' }]
  })
  await fs.writeFile(file, JSON.stringify(project))
  await crow('delete-field', path, 'Status', '--table', 'Tasks')
  assert.equal((await fs.readFile(file, 'utf-8')).includes(status), false)
})

test('mistakes are reported without touching the document', async () => {
  const { path, one } = await tasks()
  const file = join(path, 'data.json')
  const before = await fs.readFile(file, 'utf-8')
  assert.match(await failure('list-records', path), /pass --table/)
  assert.match(await failure('add-field', path, 'X', 'nonsense', '--table', 'Tasks'), /Unknown field type/)
  assert.match(
    await failure('update-record', path, one.id, { Owner: 'Nobody' }, '--table', 'Tasks'),
    /no record in "People"/
  )
  assert.match(await failure('create-project', path), /already exists/)
  assert.equal(await fs.readFile(file, 'utf-8'), before)
})

test('commands running at the same time don’t undo each other', async () => {
  const { path } = await tasks()
  const names = Array.from({ length: 8 }, (_, i) => `p${i}`)
  await Promise.all(names.map((Name) => crow('add-record', path, { Name }, '--table', 'People')))
  assert.deepEqual(Object.keys(await people(path)).sort(), ['Ada', 'Grace', ...names])
  assert.deepEqual(await fs.readdir(path), ['data.json'])
})

test('documents from before tables are read as one table', async () => {
  const path = join(root, 'Old.crow')
  await fs.mkdir(path)
  const fields = [{ id: 'f', name: 'Name', type: 'text' }]
  const records = [{ id: 'r', createdAt: '2025-01-01T00:00:00Z', values: { f: 'x' } }]
  const old = { id: 'old', name: 'Old', fields, records, views: [] }
  await fs.writeFile(join(path, 'data.json'), JSON.stringify(old))
  const { table, records: read } = await crow('list-records', path)
  assert.equal(table, 'Old')
  assert.deepEqual(read[0].values, { Name: 'x' })
})

test('the bundled copy works on its own', async () => {
  const outDir = join(root, 'bundle')
  await build({ configFile: 'vite.cli.config.ts', logLevel: 'error', build: { outDir } })
  const script = join(outDir, 'crow.mjs')
  assert.deepEqual(await fs.readdir(outDir), ['crow.mjs'])
  const path = join(root, 'Bundled.crow')
  await crowAt(script, 'create-project', path)
  const { created } = await crowAt(script, 'add-record', path, { Name: 'x' })
  assert.deepEqual(created[0].values, { Name: 'x' })
  assert.equal(existsSync(join(path, 'data.json')), true)
})
