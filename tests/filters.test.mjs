import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadApp } from './support/app.mjs'

const [{ applyFilters }, dates] = await loadApp(
  '/src/renderer/src/lib/derive.ts',
  '/src/shared/relativeDates.ts'
)
// A Wednesday.
const today = '2026-03-11'
const field = (type, extra) => ({ id: 'f', name: 'F', type, ...extra })
const matching = (type, values, operator, value) =>
  applyFilters(
    values.map((v, i) => ({ id: String(i), createdAt: '', values: v === undefined ? {} : { f: v } })),
    [{ id: 'r', fieldId: 'f', operator, value }],
    [field(type, { options: { choices: [] } })],
    'all',
    today
  ).map((r) => r.values.f)

test('spans of days include both ends', () => {
  const range = (name, day = today) => dates.resolveRange(name, day)
  assert.deepEqual(range('thisWeek'), ['2026-03-09', '2026-03-15'])
  assert.deepEqual(range('thisWeek', '2026-03-09'), ['2026-03-09', '2026-03-15'])
  assert.deepEqual(range('thisWeek', '2026-03-15'), ['2026-03-09', '2026-03-15'])
  assert.deepEqual(range('lastWeek'), ['2026-03-02', '2026-03-08'])
  assert.deepEqual(range('lastMonth'), ['2026-02-01', '2026-02-28'])
  assert.deepEqual(range('nextMonth', '2026-12-31'), ['2027-01-01', '2027-01-31'])
  assert.deepEqual(range('next7Days'), ['2026-03-11', '2026-03-17'])
  assert.deepEqual(range('last30Days'), ['2026-02-10', '2026-03-11'])
  assert.equal(dates.resolveDay('tomorrow', '2028-02-28'), '2028-02-29')
  assert.equal(dates.resolveDay('yesterday', '2026-01-01'), '2025-12-31')
})

test('dates are matched by day, timed or not', () => {
  const days = ['2026-03-10', '2026-03-11', '2026-03-11T10:00', '2026-03-12T00:30', undefined]
  assert.deepEqual(matching('date', days, 'is', 'today'), days.slice(1, 3))
  assert.deepEqual(matching('date', days, 'lt', 'today'), days.slice(0, 1))
  assert.deepEqual(matching('date', days, 'gt', 'today'), days.slice(3, 4))
  assert.deepEqual(matching('date', days, 'gt', '2026-03-11'), days.slice(3, 4))
  assert.deepEqual(matching('date', days, 'lte', 'today'), days.slice(0, 3))
  assert.deepEqual(matching('date', days, 'gte', 'tomorrow'), days.slice(3, 4))
  assert.deepEqual(matching('date', days, 'within', 'thisWeek'), days.slice(0, 4))
})

test('numbers and choices have inclusive and any-of rules', () => {
  assert.deepEqual(matching('number', [1, 2, 3], 'gte', '2'), [2, 3])
  assert.deepEqual(matching('number', [1, 2, 3], 'lte', '2'), [1, 2])
  assert.deepEqual(matching('select', ['a', 'b', 'c', undefined], 'isAnyOf', ['a', 'c']), ['a', 'c'])
  assert.deepEqual(matching('select', ['a', 'b', undefined], 'isNoneOf', ['a']), ['b', undefined])
  assert.deepEqual(matching('multiSelect', [['a', 'b'], ['b'], ['c']], 'isAnyOf', ['a', 'c']), [['a', 'b'], ['c']])
})

test('a rule that hasn’t been given a value yet lets everything through', () => {
  assert.deepEqual(matching('select', ['a', 'b'], 'isAnyOf', []), ['a', 'b'])
  assert.deepEqual(matching('date', ['2026-03-10'], 'within', undefined), ['2026-03-10'])
})
