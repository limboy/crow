import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp } from './support/app.mjs'

const [{ changeField }, { searchRecords }, { shownTables }, ops] = await loadApp(
  '/src/renderer/src/lib/convert.ts',
  '/src/renderer/src/lib/recordSearch.ts',
  '/src/renderer/src/lib/fields.ts',
  '/src/renderer/src/lib/ops.ts'
)

const createdAt = '2026-01-01T00:00:00.000Z'
const view = (filters = []) => ({
  id: 'view',
  name: 'Table',
  type: 'table',
  config: { hiddenFieldIds: [], filters, filterMatch: 'all', sorts: [] }
})
/** A table with one field besides its name, and a record per value given. */
const column = (field, ...values) => ({
  id: 't',
  name: 'T',
  fields: [
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'f', name: 'F', ...field }
  ],
  records: values.map((value, i) => ({
    id: `r${i}`,
    createdAt,
    values: value === undefined ? {} : { f: value }
  })),
  views: [view()]
})
const change = (table, field, tables = [table]) =>
  changeField(table, { id: 'f', name: 'F', ...field }, tables)
const values = (table) => table.records.map((r) => r.values.f)
const named = (table, name) =>
  table.fields.find((f) => f.id === 'f').options.choices.find((c) => c.name === name)?.id

test('text becomes choices, one per distinct value', () => {
  const { table, lost } = change(column({ type: 'text' }, 'Todo', 'Done', 'todo', undefined), {
    type: 'select',
    options: { choices: [] }
  })
  assert.equal(lost, 0)
  const [todo, done] = [named(table, 'Todo'), named(table, 'Done')]
  assert.deepEqual(values(table), [todo, done, todo, undefined])
})

test('what the new type can’t hold is counted and cleared', () => {
  const text = column({ type: 'text' }, '12', 'a dozen', '1,200', '')
  const number = change(text, { type: 'number' })
  assert.deepEqual(values(number.table), [12, undefined, 1200, undefined])
  assert.equal(number.lost, 1)
  const checkbox = change(column({ type: 'text' }, 'yes', 'no', 'maybe'), { type: 'checkbox' })
  assert.deepEqual(values(checkbox.table), [true, undefined, undefined])
  assert.equal(checkbox.lost, 1)
})

test('select and multi select share choices, commas and all', () => {
  const options = { choices: [{ id: 'x', name: 'A, B', color: 'gray' }, { id: 'y', name: 'C', color: 'red' }] }
  const multi = change(column({ type: 'select', options }, 'x', 'y'), { type: 'multiSelect', options })
  assert.deepEqual(values(multi.table), [['x'], ['y']])
  const single = change(column({ type: 'multiSelect', options }, ['x', 'y'], ['y']), { type: 'select', options })
  assert.deepEqual(values(single.table), ['x', 'y'])
  assert.equal(single.lost, 1)
})

test('changing the type drops filters that no longer mean anything', () => {
  const rule = { id: 'q', fieldId: 'f', operator: 'is', value: 'Todo' }
  const table = { ...column({ type: 'text' }, 'Todo'), views: [view([rule])] }
  assert.deepEqual(change(table, { type: 'select', options: { choices: [] } }).table.views[0].config.filters, [])
  assert.deepEqual(change(table, { type: 'url' }).table.views[0].config.filters, [rule])
})

test('renaming a field leaves its values alone', () => {
  const table = column({ type: 'text' }, 'a')
  const { table: renamed, lost } = change(table, { type: 'text', name: 'Renamed' })
  assert.equal(renamed.records, table.records)
  assert.equal(lost, 0)
})

const person = (id, name) => ({ id, createdAt, values: { n: name } })
const people = {
  id: 'people',
  name: 'People',
  fields: [{ id: 'n', name: 'Name', type: 'text' }],
  records: [person('ada', 'Ada'), person('alex1', 'Alex'), person('alex2', 'Alex'), person('l', 'Lovelace, Ada')],
  views: [view()]
}
const owner = { type: 'relation', relation: { tableId: 'people', multiple: true, inverseFieldId: 'i' } }
const paste = (text, extra = {}) => {
  const table = column(owner, undefined)
  const ambiguous = new Set()
  const pasted = ops.pasteCells(table, [[text]], {
    anchor: { recordId: 'r0', fieldId: 'f' },
    orderedRecordIds: ['r0'],
    visibleFieldIds: ['name', 'f'],
    tables: [table, people],
    ambiguous,
    ...extra
  })
  return { links: values(pasted)[0], ambiguous: [...ambiguous] }
}

test('pasted names link only when they can mean one record', () => {
  assert.deepEqual(paste('Ada'), { links: ['ada'], ambiguous: [] })
  assert.deepEqual(paste('Lovelace, Ada'), { links: ['l'], ambiguous: [] })
  assert.deepEqual(paste('Alex'), { links: undefined, ambiguous: ['Alex'] })
  assert.deepEqual(paste('Alex, Ada'), { links: ['ada'], ambiguous: ['Alex'] })
})

test('links copied from Crow paste as the very same records', () => {
  const links = [[{ tableId: 'people', ids: ['alex2', 'gone'] }]]
  assert.deepEqual(paste('Alex', { links }), { links: ['alex2'], ambiguous: [] })
  assert.deepEqual(paste('Ada', { links: [[{ tableId: 'other', ids: ['x'] }]] }).links, ['ada'])
})

test('a record created from a link picker is linked on both ends in one step', () => {
  const tasks = {
    ...column({ ...owner }, undefined, ['ada']),
    id: 'tasks'
  }
  const field = tasks.fields[1]
  const linked = {
    ...people,
    records: people.records.map((r) => (r.id === 'ada' ? { ...r, values: { ...r.values, i: ['r1'] } } : r)),
    fields: [
      ...people.fields,
      { id: 'i', name: 'Tasks', type: 'relation', relation: { tableId: 'tasks', multiple: true, inverseFieldId: 'f' } }
    ]
  }
  const project = { id: 'p', name: 'P', createdAt, updatedAt: createdAt, tables: [tasks, linked] }
  const next = ops.createLinkedRecord(project, field, 'r1', 'Grace')
  const created = next.tables[1].records.at(-1)
  assert.equal(created.values.n, 'Grace')
  assert.deepEqual(created.values.i, ['r1'])
  assert.deepEqual(next.tables[0].records[1].values.f, ['ada', created.id])
  assert.equal(ops.createLinkedRecord(project, field, 'missing', 'Grace'), project)
})

test('a choice created from a picker is added to what was picked', () => {
  const options = { choices: [{ id: 'x', name: 'X', color: 'gray' }] }
  const table = ops.pickNewChoice(column({ type: 'multiSelect', options }, ['x']), 'r0', 'f', 'New')
  assert.deepEqual(values(table), [['x', named(table, 'New')]])
})

test('changing several records at once touches only those it changes', () => {
  const options = { choices: ['x', 'y', 'z'].map((id) => ({ id, name: id, color: 'gray' })) }
  const table = column({ type: 'multiSelect', options }, ['x'], undefined, ['y'], ['x'])
  const ids = ['r0', 'r1', 'r2']
  const added = ops.setRecordsValue(table, ids, 'f', ['y'], 'add')
  assert.deepEqual(values(added), [['x', 'y'], ['y'], ['y'], ['x']])
  assert.equal(added.records[2], table.records[2])
  assert.deepEqual(values(ops.setRecordsValue(table, ids, 'f', ['x'], 'remove')), [[], undefined, ['y'], ['x']])
  assert.deepEqual(values(ops.setRecordsValue(table, ids, 'f', undefined)), [undefined, undefined, undefined, ['x']])
  assert.equal(ops.setRecordsValue(table, ['r1'], 'f', undefined), table)
})

test('records are found by any field, best matches first', () => {
  const notes = {
    ...column({ type: 'text' }, 'met Ada yesterday', 'nothing'),
    id: 'notes',
    name: 'Notes'
  }
  const hits = searchRecords([notes, people], ' ada', 10)
  assert.deepEqual(hits.map((h) => h.recordId), ['ada', 'l', 'r0'])
  assert.equal(hits[2].context, 'F: met Ada yesterday')
  assert.equal(searchRecords([notes, people], 'a', 2).length, 2)
  assert.deepEqual(searchRecords([people], '  ', 10), [])
})

test('lookups and rollups are filled in for show, and convert to what they show', () => {
  const tasks = {
    ...column({ type: 'relation', relation: { tableId: 'items', multiple: true, inverseFieldId: 'i' } }, ['a', 'b'], undefined, ['gone']),
    id: 'tasks'
  }
  const linked = { relationFieldId: 'f', fieldId: 'n' }
  tasks.fields = [
    ...tasks.fields,
    { id: 'avg', name: 'Avg', type: 'rollup', linked: { ...linked, aggregate: 'average' } },
    { id: 'sum', name: 'Sum', type: 'rollup', linked: { ...linked, aggregate: 'sum' } },
    { id: 'look', name: 'Look', type: 'lookup', linked }
  ]
  const items = {
    id: 'items',
    name: 'Items',
    fields: [{ id: 'n', name: 'N', type: 'number' }],
    records: [{ id: 'a', createdAt, values: { n: 1 } }, { id: 'b', createdAt, values: { n: 2 } }],
    views: [view()]
  }
  const tables = shownTables([tasks, items])
  const seen = (id) => tables[0].records.map((r) => r.values[id])
  assert.deepEqual(seen('avg'), [1.5, undefined, undefined])
  assert.deepEqual(seen('sum'), [3, 0, 0])
  assert.deepEqual(seen('look'), ['1, 2', undefined, undefined])
  assert.equal(tables[1], items)
  assert.equal('avg' in tasks.records[0].values, false)
  // The same copies as long as nothing they show has changed.
  assert.equal(shownTables([{ ...tasks }, items])[0].records[0], tables[0].records[0])

  const { table, lost } = changeField(tasks, { id: 'avg', name: 'Avg', type: 'number' }, tables)
  assert.deepEqual(table.records.map((r) => r.values.avg), [1.5, undefined, undefined])
  assert.equal(lost, 0)
})

test('setting a value a record already has changes nothing', () => {
  const table = column({ type: 'multiSelect' }, ['a', 'b'], undefined)
  // The very same table is how an edit says there's nothing to save or undo.
  assert.equal(ops.setRecordValue(table, 'r0', 'f', ['a', 'b']), table)
  assert.equal(ops.setRecordValue(table, 'r1', 'f', undefined), table)
  assert.equal(ops.setRecordValue(table, 'missing', 'f', ['a']), table)

  const changed = ops.setRecordValue(table, 'r1', 'f', ['a'])
  assert.deepEqual(values(changed), [['a', 'b'], ['a']])
  assert.equal(changed.records[0], table.records[0])
})
