import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp, project, record, recordIds, setValue, withRecords } from './support/app.mjs'

const [{ mergeProjects }] = await loadApp('/src/shared/merge.ts')
const base = project('p', 'a', 'b', 'c')
const value = (merged, id, field) =>
  merged.tables[0].records.find((r) => r.id === id).values[field]

test('nothing changed outside: mine comes back untouched', () => {
  const mine = setValue(base, 'a', 'note', 'mine')
  assert.equal(mergeProjects(base, mine, structuredClone(base)), mine)
})

test('edits to different records and different cells of one record both survive', () => {
  const mine = setValue(setValue(base, 'a', 'note', 'mine'), 'b', 'note', 'mine')
  const theirs = setValue(setValue(base, 'a', 'name', 'theirs'), 'c', 'note', 'theirs')
  const merged = mergeProjects(base, mine, theirs)
  assert.equal(value(merged, 'a', 'note'), 'mine')
  assert.equal(value(merged, 'a', 'name'), 'theirs')
  assert.equal(value(merged, 'b', 'note'), 'mine')
  assert.equal(value(merged, 'c', 'note'), 'theirs')
})

test('the same cell changed on both sides keeps mine', () => {
  const merged = mergeProjects(
    base,
    setValue(base, 'a', 'note', 'mine'),
    setValue(base, 'a', 'note', 'theirs')
  )
  assert.equal(value(merged, 'a', 'note'), 'mine')
})

test('records added on both sides are all kept, in place', () => {
  const mine = withRecords(base, ([a, ...rest]) => [a, record('mine'), ...rest])
  const theirs = withRecords(base, (records) => [...records, record('theirs')])
  assert.deepEqual(recordIds(mergeProjects(base, mine, theirs)), ['a', 'mine', 'b', 'c', 'theirs'])
})

test('deletes apply from either side, unless the other side edited the record', () => {
  const mine = withRecords(setValue(base, 'c', 'note', 'mine'), (records) =>
    records.filter((r) => r.id !== 'a')
  )
  const theirs = withRecords(base, (records) => records.filter((r) => r.id === 'a'))
  assert.deepEqual(recordIds(mergeProjects(base, mine, theirs)), ['c'])
})

test('my reordering is kept when the other side only added', () => {
  const mine = withRecords(base, ([a, b, c]) => [c, a, b])
  const theirs = withRecords(base, (records) => [...records, record('new')])
  assert.deepEqual(recordIds(mergeProjects(base, mine, theirs)), ['c', 'new', 'a', 'b'])
})

test('lists of choices merge by what each side added and removed', () => {
  const tagged = setValue(base, 'a', 'tags', ['x', 'y'])
  const merged = mergeProjects(
    tagged,
    setValue(tagged, 'a', 'tags', ['x', 'y', 'mine']),
    setValue(tagged, 'a', 'tags', ['y', 'theirs'])
  )
  assert.deepEqual(value(merged, 'a', 'tags'), ['y', 'mine', 'theirs'])
})

test('a key set to undefined counts as missing', () => {
  const mine = setValue(base, 'a', 'note', undefined)
  assert.equal(mergeProjects(base, mine, structuredClone(base)), mine)
})

test('a large paste on one side merges without trouble', () => {
  const many = Array.from({ length: 20000 }, (_, i) => record(`row${i}`))
  const mine = withRecords(base, (records) => [...records, ...many])
  const merged = mergeProjects(base, mine, setValue(base, 'a', 'note', 'theirs'))
  assert.equal(merged.tables[0].records.length, 20003)
  assert.equal(value(merged, 'a', 'note'), 'theirs')
})
