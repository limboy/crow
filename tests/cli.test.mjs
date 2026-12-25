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
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'))
  assert.deepEqual(await crowAt(script, 'version'), { version })
  const path = join(root, 'Bundled.crow')
  await crowAt(script, 'create-project', path)
  const { created } = await crowAt(script, 'add-record', path, { Name: 'x' })
  assert.deepEqual(created[0].values, { Name: 'x' })
  assert.equal(existsSync(join(path, 'data.json')), true)
})

test('version reports package.json version for version, --version and -v', async () => {
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'))
  assert.deepEqual(await crow('version'), { version })
  assert.deepEqual(await crow('--version'), { version })
  assert.deepEqual(await crow('-v'), { version })
})

/** Four tasks spread around today, with hours and owners. */
async function dated() {
  const { path } = await tasks()
  const t = ['--table', 'Tasks']
  await crow('add-field', path, 'Due', 'date', ...t)
  await crow('add-field', path, 'Hours', 'number', ...t)
  const day = (offset) => {
    const d = new Date()
    d.setDate(d.getDate() + offset)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  await crow('delete-records', path, '--where', {}, '--yes', ...t)
  await crow('add-record', path, [
    { Title: 'late', Status: 'Todo', Due: day(-1), Hours: 0.1, Owner: 'Ada' },
    { Title: 'now', Status: 'New', Due: `${day(0)}T10:00`, Hours: 0.2, Owner: 'Ada' },
    { Title: 'soon', Status: 'Todo', Due: day(1), Hours: 5, Owner: 'Grace' },
    { Title: 'someday' }
  ], ...t)
  const titles = async (...args) =>
    (await crow('list-records', path, ...t, ...args)).records.map((r) => r.values.Title)
  return { path, t, titles }
}

test('records are queried by operator and relative date', async () => {
  const { path, t, titles } = await dated()
  const where = (query) => titles('--where', query)
  assert.deepEqual(await where({ Due: { lt: 'today' } }), ['late'])
  assert.deepEqual(await where({ due: { is: 'today' } }), ['now'])
  assert.deepEqual(await where({ Due: { gte: 'today' }, Hours: { lt: 1 } }), ['now'])
  assert.deepEqual(await where({ Due: { within: 'next7Days' } }), ['now', 'soon'])
  assert.deepEqual(await where({ Status: { in: ['New', null] } }), ['now', 'someday'])
  assert.deepEqual(await where({ Title: { contains: 'SO' }, Due: { empty: true } }), ['someday'])
  assert.deepEqual(await where({ Owner: 'Ada' }), ['late', 'now'])
  assert.match(await failure('list-records', path, ...t, '--where', { Due: { before: 'today' } }), /Unknown operator/)
  assert.match(await failure('list-records', path, ...t, '--where', { Title: { gt: 'a' } }), /no order/)
})

test('records are sorted, with empty values last either way', async () => {
  const { titles } = await dated()
  assert.deepEqual(await titles('--sort', 'Due'), ['late', 'now', 'soon', 'someday'])
  assert.deepEqual(await titles('--sort', '-Due'), ['soon', 'now', 'late', 'someday'])
  assert.deepEqual(await titles('--sort', 'Status,-Hours', '--limit', '2'), ['soon', 'late'])
})

test('several records are updated or deleted in one write', async () => {
  const { path, t, titles } = await dated()
  const { updated } = await crow('update-records', path, '--where', { Status: 'Todo' }, '--set', { Status: 'Done', Owner: 'Grace' }, ...t)
  assert.deepEqual(updated.map((r) => [r.values.Title, r.values.Status]), [['late', 'Done'], ['soon', 'Done']])
  assert.deepEqual(await people(path), { Ada: ['now'], Grace: ['late', 'soon'] })
  await crow('update-records', path, updated.map((r, i) => ({ id: r.id, values: { Title: `t${i}` } })), ...t)
  assert.deepEqual(await titles(), ['t0', 'now', 't1', 'someday'])
  assert.match(await failure('delete-records', path, '--where', { Status: 'Done' }, ...t), /Refusing to delete the 2 records/)
  await crow('delete-records', path, updated[0].id, updated[1].id, ...t)
  assert.deepEqual(await titles(), ['now', 'someday'])
  assert.deepEqual(await people(path), { Ada: ['now'], Grace: [] })
})

test('a field is renamed and its choices changed without touching values', async () => {
  const { path, t } = await dated()
  const { tables } = await crow('update-field', path, 'Status', '--rename', 'State', '--rename-choice', 'Todo=To do', '--add-choices', 'Done,new', ...t)
  const field = tables[0].fields.find((f) => f.name === 'State')
  assert.deepEqual(field.choices, ['To do', 'New', 'Done'])
  const { records } = await crow('list-records', path, ...t)
  assert.deepEqual(records.map((r) => r.values.State), ['To do', 'New', 'To do', undefined])
  assert.match(await failure('update-field', path, 'Title', '--rename', 'Due', ...t), /already has a field/)
})

test('lookups and rollups read the linked records', async () => {
  const { path, t } = await dated()
  const p = ['--table', 'People']
  await crow('add-field', path, 'Count', 'rollup', '--through', 'Tasks', ...p)
  await crow('add-field', path, 'Total', 'rollup', '--through', 'Tasks', '--aggregate', 'sum', '--field', 'Hours', ...p)
  await crow('add-field', path, 'States', 'lookup', '--through', 'Tasks', '--field', 'Status', ...p)
  const { records } = await crow('list-records', path, ...p, '--where', { Total: { lt: 1 } })
  assert.equal(records.length, 1)
  const { Count, Total, States } = records[0].values
  assert.deepEqual([Count, Total, States], [2, 0.3, 'Todo, New'])
  const stored = JSON.parse(await fs.readFile(join(path, 'data.json'), 'utf-8'))
  const counted = stored.tables[0].fields.find((f) => f.name === 'Count')
  assert.ok(stored.tables[0].records.every((r) => !(counted.id in r.values)))
  assert.match(await failure('update-record', path, records[0].id, { Total: 3 }, ...p), /can't be written/)
  assert.match(await failure('add-field', path, 'X', 'rollup', '--through', 'Tasks', '--aggregate', 'sum', '--field', 'Title', ...p), /needs a number field/)
  assert.match(await failure('add-field', path, 'X', 'lookup', '--through', 'Owner', '--field', 'Total', ...t), /can't show/)
})

test('date ranges and date formulas are queried like the app filters them', async () => {
  const { path, t, titles } = await dated()
  const where = (query) => titles('--where', query)
  await crow('delete-records', path, '--where', {}, '--yes', ...t)
  await crow('add-record', path, [
    { Title: 'span', Due: '2026-12-01/2026-12-31', Hours: 2 },
    { Title: 'day', Due: '2026-12-02', Hours: 1 },
    { Title: 'none' }
  ], ...t)
  await crow('add-field', path, 'Next', 'formula', '--formula', 'IF({Due}, DATEADD(DATESTART({Due}), 1, "day"), 7)', ...t)
  assert.deepEqual(await where({ Due: { is: '2026-12-15' } }), ['span'])
  assert.deepEqual(await where({ Due: { isNot: '2026-12-15' } }), ['day', 'none'])
  assert.deepEqual(await where({ Due: { gte: '2026-12-15' } }), ['span'])
  assert.deepEqual(await where({ Due: { is: '2026-12-31T10:00' } }), ['span'])
  assert.deepEqual(await where({ Due: { gt: '2026-12-01' } }), ['day'])
  assert.deepEqual(await where({ Due: { lte: '2026-12-01' } }), ['span'])
  assert.deepEqual(await where({ Next: { gte: '2026-12-03' } }), ['day'])
  assert.deepEqual(await where({ Next: { is: '2026-12-02' } }), ['span'])
  assert.deepEqual(await where({ Next: { gt: 5 } }), ['none'])
  assert.match(await failure('list-records', path, ...t, '--where', { Next: { gt: 'soon' } }), /a number or a date/)
})

test('records are linked by the name a formula gives them', async () => {
  const { path } = await tasks()
  const t = ['--table', 'Tasks']
  await crow('create-table', path, 'Staff', '--fields', [
    { name: 'Full', type: 'formula', formula: '{First} & "!"' },
    { name: 'First', type: 'text' }
  ])
  await crow('add-record', path, [{ First: 'Ada' }, { First: 'Alan' }], '--table', 'Staff')
  await crow('add-field', path, 'Lead', 'relation', '--link-table', 'Staff', ...t)
  const { created } = await crow('add-record', path, { Title: 'x', Lead: 'Ada!' }, ...t)
  assert.deepEqual(created[0].values.Lead, ['Ada!'])
  const { records } = await crow('list-records', path, ...t, '--where', { Lead: 'Ada!' })
  assert.deepEqual(records.map((r) => r.values.Title), ['x'])
})

test('a rollup filter is checked against the field it filters by', async () => {
  const { path, t } = await dated()
  const p = ['--table', 'People']
  await crow('add-field', path, 'Tags', 'multiSelect', '--choices', 'Urgent,Later', ...t)
  await crow('add-field', path, 'Billed', 'checkbox', ...t)
  await crow('update-records', path, '--where', { Owner: 'Ada' }, '--set', { Tags: ['Urgent'] }, ...t)
  await crow('update-records', path, '--where', { Title: 'now' }, '--set', { Billed: true }, ...t)
  const add = (name, rule) => ['add-field', path, name, 'rollup', '--through', 'Tasks', '--filter', [rule], ...p]
  await crow(...add('Urgent', { field: 'Tags', value: 'Urgent' }))
  await crow(...add('Unbilled', { field: 'Billed', operator: 'is', value: false }))
  const { records } = await crow('list-records', path, ...p)
  const counts = Object.fromEntries(records.map((r) => [r.values.Name, [r.values.Urgent, r.values.Unbilled]]))
  assert.deepEqual([counts.Ada, counts.Grace], [[2, 1], [0, 1]])
  assert.match(await failure(...add('X', { field: 'Tags', operator: 'is', value: 'Urgent' })), /doesn't work on "Tags"/)
  assert.match(await failure(...add('X', { field: 'Title', operator: 'contains' })), /needs a "value"/)
  assert.match(await failure(...add('X', { field: 'Due', operator: 'lt', value: 'soon' })), /compared with a date/)
})

/** A table with one field of each kind that views and charts tell apart. */
async function sales() {
  const path = join(root, `Sales ${++count}.crow`)
  await crow('create-project', path, '--table', 'Orders', '--fields', [
    { name: 'Title', type: 'text' },
    { name: 'Status', type: 'select', choices: ['Open', 'Paid'] },
    { name: 'Price', type: 'number' },
    { name: 'Date', type: 'date' },
    { name: 'Photo', type: 'image' },
    { name: 'Size, cm', type: 'number' }
  ])
  const read = async () => JSON.parse(await fs.readFile(join(path, 'data.json'), 'utf-8')).tables[0]
  const views = async () => (await crow('list-views', path)).views
  return { path, read, views }
}

test('views are created with the settings that suit their type', async () => {
  const { path, read, views } = await sales()
  const { view } = await crow('create-view', path, 'Big', 'table', '--group-by', 'status', '--sort',
    'Date,-Price', '--hide', ['Size, cm'], '--order', 'Title,Price', '--freeze', '2', '--row-height', 'tall',
    '--filter', [{ field: 'Status', operator: 'isAnyOf', value: ['Paid'] }, { field: 'Price', operator: 'gt', value: 5 }],
    '--filter-match', 'any')
  const { id, ...settings } = view
  assert.deepEqual(settings, {
    name: 'Big', type: 'table', groupBy: 'Status', rowHeight: 'tall', freeze: 2, hide: ['Size, cm'],
    order: ['Title', 'Price'], sort: ['Date', '-Price'],
    filter: [{ field: 'Status', operator: 'isAnyOf', value: ['Paid'] }, { field: 'Price', operator: 'gt', value: 5 }],
    filterMatch: 'any'
  })
  const table = await read()
  const idOf = (name) => table.fields.find((f) => f.name === name).id
  const { config } = table.views.find((v) => v.id === id)
  assert.equal(config.groupByFieldId, idOf('Status'))
  assert.deepEqual(config.sorts, [
    { fieldId: idOf('Date'), direction: 'asc' },
    { fieldId: idOf('Price'), direction: 'desc' }
  ])
  assert.deepEqual(config.filters[0].value, [table.fields[1].options.choices[1].id])

  // Left unsaid, a view uses the first field it can.
  await crow('create-view', path, 'Board', 'kanban')
  await crow('create-view', path, 'Covers', 'gallery')
  await crow('create-view', path, 'When', 'calendar', '--mode', 'week')
  const [, , board, covers, when] = await views()
  assert.equal(board.groupBy, 'Status')
  assert.equal(covers.cover, 'Photo')
  assert.deepEqual([when.date, when.mode], ['Date', 'week'])
})

test('updating a view changes only what is named, and an empty value clears it', async () => {
  const { path, read } = await sales()
  await crow('create-view', path, 'Late', 'table', '--group-by', 'Status', '--sort', 'Date', '--hide', 'Photo')
  // Settings only the app has stay put.
  const file = join(path, 'data.json')
  const project = JSON.parse(await fs.readFile(file, 'utf-8'))
  Object.assign(project.tables[0].views[1].config, { columnWidths: { x: 90 }, collapsedGroups: ['g'] })
  await fs.writeFile(file, JSON.stringify(project))
  const { view } = await crow('update-view', path, 'late', '--rename', 'Overdue', '--sort', '')
  assert.deepEqual([view.name, view.groupBy, view.hide, view.sort], ['Overdue', 'Status', ['Photo'], undefined])
  assert.deepEqual((await read()).views[1].config.collapsedGroups, ['g'])
  const cleared = await crow('update-view', path, 'Overdue', '--group-by', '', '--hide', '')
  assert.deepEqual([cleared.view.groupBy, cleared.view.hide], [null, undefined])
  const { config } = (await read()).views[1]
  assert.deepEqual([config.columnWidths, config.collapsedGroups], [{ x: 90 }, undefined])
  await crow('delete-view', path, 'Overdue')
  assert.match(await failure('delete-view', path, 'Table'), /only view/)
})

test('charts are added, found by title, changed, moved and deleted', async () => {
  const { path, read, views } = await sales()
  await crow('create-view', path, 'Overview', 'dashboard')
  await crow('add-chart', path, 'metric', '--aggregate', 'sum', '--field', 'Price')
  await crow('add-chart', path, 'column', '--group-by', 'Status', '--page-by', 'Date', '--date-grain', 'week')
  const { chart } = await crow('add-chart', path, 'line', '--group-by', 'Date', '--position', '1', '--size', 'full',
    '--filter', [{ field: 'Status', value: 'Paid' }])
  assert.deepEqual({ ...chart, id: '' }, {
    id: '', title: 'Records by Date', type: 'line', aggregate: 'count', groupBy: 'Date', dateGrain: 'month', limit: 8,
    size: 'full', filter: [{ field: 'Status', operator: 'is', value: 'Paid' }], filterMatch: 'all'
  })
  const titles = async () => (await views())[1].charts.map((c) => c.title)
  assert.deepEqual(await titles(), ['Records by Date', 'Sum of Price', 'Records by Status'])

  // Turning into a type that groups nothing drops what grouped it.
  const metric = await crow('update-chart', path, 'records by status', '--type', 'metric', '--title', 'Orders')
  assert.deepEqual([metric.chart.title, metric.chart.groupBy, metric.chart.pageBy, metric.chart.limit],
    ['Orders', undefined, undefined, undefined])
  const counted = await crow('update-chart', path, 'Sum of Price', '--aggregate', 'count', '--position', '9')
  assert.equal(counted.chart.field, undefined)
  await crow('update-chart', path, chart.id.slice(0, 8), '--filter', '')
  assert.deepEqual((await read()).views[1].config.charts[0].filters, [])
  assert.deepEqual(await titles(), ['Records by Date', 'Orders', 'Records'])
  await crow('delete-chart', path, 'Orders')
  await crow('delete-field', path, 'Date')
  const [broken] = (await views())[1].charts
  assert.match(broken.issue, /group by/)
})

test('views and charts that wouldn’t work are refused, and nothing is written', async () => {
  const { path } = await sales()
  await crow('create-table', path, 'Plain', '--fields', [{ name: 'Name', type: 'text' }])
  const t = ['--table', 'Orders']
  assert.match(await failure('add-chart', path, 'bar', ...t), /no dashboard/)
  await crow('create-view', path, 'One', 'dashboard', ...t)
  await crow('add-chart', path, 'bar', '--group-by', 'Status', ...t)
  await crow('add-chart', path, 'column', '--group-by', 'Status', ...t)
  const file = join(path, 'data.json')
  const before = await fs.readFile(file, 'utf-8')
  const refused = [
    [/pass --table/, 'list-views', path],
    [/Unknown view type/, 'create-view', path, 'X', 'grid', ...t],
    [/already has a view/, 'create-view', path, 'one', 'table', ...t],
    [/has none/, 'create-view', path, 'X', 'kanban', '--table', 'Plain'],
    [/needs a date field/, 'create-view', path, 'X', 'calendar', '--table', 'Plain'],
    [/select field/, 'create-view', path, 'X', 'kanban', '--group-by', 'Price', ...t],
    [/isn't a setting of a gallery view/, 'create-view', path, 'X', 'gallery', '--group-by', 'Status', ...t],
    [/--groupby isn't a setting/, 'create-view', path, 'X', 'table', '--groupby', 'Status', ...t],
    [/--sort needs a value/, 'create-view', path, 'X', 'table', '--sort', ...t],
    [/can't be hidden/, 'create-view', path, 'X', 'gallery', '--hide', 'Title', ...t],
    [/whole number/, 'create-view', path, 'X', 'table', '--freeze', '1.5', ...t],
    [/No view named/, 'update-view', path, 'Nope', '--sort', 'Date', ...t],
    [/is a table view/, 'add-chart', path, 'metric', '--view', 'Table', ...t],
    [/Unknown chart type/, 'add-chart', path, 'pie', ...t],
    [/--group-by <name>/, 'add-chart', path, 'bar', ...t],
    [/needs a number field/, 'add-chart', path, 'metric', '--aggregate', 'sum', ...t],
    [/reads no field/, 'add-chart', path, 'metric', '--field', 'Price', ...t],
    [/"Title" is a text field/, 'add-chart', path, 'metric', '--aggregate', 'sum', '--field', 'Title', ...t],
    [/slices have to add up/, 'add-chart', path, 'donut', '--group-by', 'Status', '--aggregate', 'average', '--field', 'Price', ...t],
    [/--group-by would do nothing/, 'add-chart', path, 'metric', '--group-by', 'Status', ...t],
    [/--sort would do nothing/, 'add-chart', path, 'line', '--group-by', 'Date', '--sort', 'valueAsc', ...t],
    [/--date-grain would do nothing/, 'add-chart', path, 'bar', '--group-by', 'Status', '--date-grain', 'day', ...t],
    [/from 2 to 100/, 'add-chart', path, 'bar', '--group-by', 'Status', '--limit', '1', ...t],
    [/2 charts on "One" are titled/, 'delete-chart', path, 'Records by Status', ...t]
  ]
  await Promise.all(refused.map(async ([message, ...args]) => assert.match(await failure(...args), message)))
  assert.equal(await fs.readFile(file, 'utf-8'), before)
  await crow('create-view', path, 'Two', 'dashboard', ...t)
  assert.match(await failure('add-chart', path, 'metric', ...t), /pass --view/)
})

test('filters read back can be given again, linked records included', async () => {
  const { path } = await tasks()
  const t = ['--table', 'Tasks']
  const filter = [
    { field: 'Owner', operator: 'contains', value: 'Ada' },
    { field: 'Status', operator: 'is', value: 'Todo' },
    { field: 'Title', operator: 'isNotEmpty' }
  ]
  const { view } = await crow('create-view', path, 'Hers', 'table', '--filter', filter, ...t)
  assert.deepEqual(view.filter, filter)
  // A name two people share can't stand for either, so the id is given.
  await crow('add-record', path, { Name: 'Ada' }, '--table', 'People')
  const [, hers] = (await crow('list-views', path, ...t)).views
  assert.match(hers.filter[0].value, /^[0-9a-f-]{36}$/)
  const again = await crow('update-view', path, 'Hers', '--filter', hers.filter, ...t)
  assert.deepEqual(again.view.filter, hers.filter)
})
