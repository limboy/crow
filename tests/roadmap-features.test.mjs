import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { loadApp } from './support/app.mjs'

const [
  { displayValue, FIELD_TYPES, formatNumberValue, operatorsFor, orderedFields, progressRatio, shownTables },
  { applyFilters, applySorts, recordColors },
  { cellToText, parseCellText },
  { changeField },
  { summaryValue },
  ops,
  { evaluateFormula, formulaFieldRef, renameFormulaFieldRefs, validateFormula },
  { buildDateValue, dateValueParts },
  { migrateProject },
  { deleteField, patchTable },
  { filterOperatorsFor, operatorNeedsValue }
] = await loadApp(
  '/src/renderer/src/lib/fields.ts',
  '/src/renderer/src/lib/derive.ts',
  '/src/renderer/src/lib/cellText.ts',
  '/src/renderer/src/lib/convert.ts',
  '/src/renderer/src/lib/summary.ts',
  '/src/renderer/src/lib/ops.ts',
  '/src/shared/formula.ts',
  '/src/shared/dateValues.ts',
  '/src/shared/migrate.ts',
  '/src/shared/tables.ts',
  '/src/shared/filterRecords.ts'
)

const CLI = resolve('cli/crow.mjs')
const createdAt = '2026-01-01T00:00:00.000Z'

const runCli = (...args) =>
  JSON.parse(execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf-8' }))

// --- 1. Per-view column order, frozen columns, collapsible groups -----------

test('per-view column order reorders only the target view and appends new fields', () => {
  const fields = [
    { id: 'a', name: 'A', type: 'text' },
    { id: 'b', name: 'B', type: 'text' },
    { id: 'c', name: 'C', type: 'text' }
  ]
  const table = {
    id: 't1',
    name: 'T1',
    fields,
    records: [],
    views: [
      { id: 'v1', name: 'Main', type: 'table', config: { hiddenFieldIds: [], filters: [], filterMatch: 'all', sorts: [] } },
      { id: 'v2', name: 'Alt', type: 'table', config: { hiddenFieldIds: [], filters: [], filterMatch: 'all', sorts: [] } }
    ]
  }

  const moved = ops.moveViewField(table, 'v1', 'c', 'a')
  assert.deepEqual(
    moved.fields.map((f) => f.id),
    ['a', 'b', 'c']
  )
  assert.deepEqual(
    orderedFields(moved.fields, moved.views[0].config.fieldOrder).map((f) => f.id),
    ['c', 'a', 'b']
  )
  assert.deepEqual(
    orderedFields(moved.fields, moved.views[1].config.fieldOrder).map((f) => f.id),
    ['a', 'b', 'c']
  )

  // Newly added field appends cleanly; stale ids are ignored.
  const withD = ops.addField(moved, { id: 'd', name: 'D', type: 'number' })
  assert.deepEqual(
    orderedFields(withD.fields, ['stale', ...withD.views[0].config.fieldOrder]).map((f) => f.id),
    ['c', 'a', 'b', 'd']
  )
})

test('migrateProject preserves frozenColumns, collapsedGroups, fieldOrder, and colorRules', () => {
  const migrated = migrateProject({
    id: 'p1',
    name: 'P',
    createdAt,
    updatedAt: createdAt,
    tables: [
      {
        id: 't1',
        name: 'T',
        fields: [{ id: 'f1', name: 'Name', type: 'text' }],
        records: [],
        views: [
          {
            id: 'v1',
            name: 'Table',
            type: 'table',
            config: {
              hiddenFieldIds: [],
              fieldOrder: ['f1'],
              frozenColumns: 2,
              collapsedGroups: ['g1'],
              filters: [],
              filterMatch: 'all',
              sorts: [],
              colorRules: [
                {
                  id: 'cr1',
                  color: 'red',
                  target: 'row',
                  filters: [{ id: 'fr1', fieldId: 'f1', operator: 'contains', value: 'urgent' }],
                  filterMatch: 'all'
                },
                null
              ]
            }
          }
        ]
      }
    ]
  })
  const cfg = migrated.tables[0].views[0].config
  assert.equal(cfg.frozenColumns, 2)
  assert.deepEqual(cfg.collapsedGroups, ['g1'])
  assert.deepEqual(cfg.fieldOrder, ['f1'])
  assert.equal(cfg.colorRules.length, 1)
  assert.equal(cfg.colorRules[0].color, 'red')
})

test('deleteField cleans fieldOrder, collapsedGroups, and colorRules', () => {
  const table = {
    id: 't1',
    name: 'T',
    fields: [
      { id: 'f1', name: 'Name', type: 'text' },
      { id: 'f2', name: 'Status', type: 'text' }
    ],
    records: [],
    views: [
      {
        id: 'v1',
        name: 'Table',
        type: 'table',
        config: {
          hiddenFieldIds: ['f2'],
          fieldOrder: ['f2', 'f1'],
          groupByFieldId: 'f2',
          collapsedGroups: ['Open'],
          filters: [],
          filterMatch: 'all',
          sorts: [],
          colorRules: [
            { id: 'c1', color: 'red', target: 'cell', fieldId: 'f2', filters: [], filterMatch: 'all' },
            {
              id: 'c2',
              color: 'blue',
              target: 'row',
              filters: [{ id: 'r1', fieldId: 'f2', operator: 'is', value: 'Open' }],
              filterMatch: 'all'
            }
          ]
        }
      }
    ]
  }
  const cleaned = deleteField(table, 'f2')
  const cfg = cleaned.views[0].config
  assert.deepEqual(cfg.fieldOrder, ['f1'])
  assert.equal(cfg.groupByFieldId, undefined)
  assert.equal(cfg.collapsedGroups, undefined)
  assert.equal(cfg.colorRules.length, 1)
  assert.equal(cfg.colorRules[0].id, 'c2')
  assert.deepEqual(cfg.colorRules[0].filters, [])
})

// --- 2. Number & Date formatting, Date ranges, Conditional formatting -------

test('number formatting renders decimal, currency, percent, and progress styles', () => {
  assert.equal(
    formatNumberValue(1234.5, { style: 'currency', currency: '$', precision: 2, thousands: true }),
    '$1,234.50'
  )
  assert.equal(
    formatNumberValue(-50, { style: 'currency', currency: '¥', precision: 0, thousands: true }),
    '-¥50'
  )
  assert.equal(formatNumberValue(0.754, { style: 'percent', precision: 1 }), '75.4%')
  assert.equal(formatNumberValue(75, { style: 'progress', progressMax: 100 }), '75%')
  assert.equal(progressRatio(150, { style: 'progress', progressMax: 100 }), 1)
  assert.equal(progressRatio(-10, { style: 'progress', progressMax: 100 }), 0)

  // Parsing percentages & currency round-trips back to numbers
  const numField = { id: 'n', name: 'Rate', type: 'number', numberFormat: { style: 'percent' } }
  assert.deepEqual(parseCellText(numField, '75%', { choices: [], tables: [] }), { value: 0.75 })
  assert.deepEqual(parseCellText(numField, '$1,250.50', { choices: [], tables: [] }), { value: 1250.5 })

  // Numeric summaries inherit field number formatting
  const priceField = {
    id: 'p',
    name: 'Price',
    type: 'number',
    numberFormat: { style: 'currency', currency: '$', precision: 2 }
  }
  const rows = [
    { id: '1', createdAt, values: { p: 10 } },
    { id: '2', createdAt, values: { p: 25.5 } }
  ]
  assert.equal(summaryValue(priceField, 'sum', rows), '$35.50')
})

test('date ranges parse, normalize, format, filter, and summarize cleanly', () => {
  assert.deepEqual(dateValueParts('2026-09-05/2026-09-01'), {
    date: '2026-09-01',
    time: undefined,
    endDate: '2026-09-05',
    endTime: undefined
  })
  assert.equal(buildDateValue({ date: '2026-09-05', endDate: '2026-09-01' }), '2026-09-01/2026-09-05')

  const field = { id: 'd', name: 'Dates', type: 'date', dateRange: true, dateFormat: 'dash' }
  assert.equal(displayValue(field, '2026-09-01/2026-09-05'), '2026-09-01 → 2026-09-05')
  assert.equal(cellToText(field, '2026-09-01/2026-09-05'), '2026-09-01/2026-09-05')
  assert.deepEqual(parseCellText(field, '2026-09-01 → 2026-09-05', { choices: [], tables: [] }), {
    value: '2026-09-01/2026-09-05'
  })

  const rows = [
    { id: 'r1', createdAt, values: { d: '2026-09-01/2026-09-05' } },
    { id: 'r2', createdAt, values: { d: '2026-09-10/2026-09-12' } }
  ]
  // `is` matches any day inside the range
  const onSep3 = applyFilters(
    rows,
    [{ id: 'f', fieldId: 'd', operator: 'is', value: '2026-09-03' }],
    [field],
    'all',
    '2026-09-03'
  )
  assert.deepEqual(
    onSep3.map((r) => r.id),
    ['r1']
  )
  // `within` matches overlapping ranges (today = 2026-09-04, next7Days = Sep 4..10 overlaps both!)
  const overlap = applyFilters(
    rows,
    [{ id: 'f', fieldId: 'd', operator: 'within', value: 'next7Days' }],
    [field],
    'all',
    '2026-09-04'
  )
  assert.deepEqual(
    overlap.map((r) => r.id),
    ['r1', 'r2']
  )
  // Summary uses earliest start and latest end across ranges
  assert.equal(summaryValue(field, 'earliest', rows), '2026-09-01')
  assert.equal(summaryValue(field, 'latest', rows), '2026-09-12')
  assert.equal(summaryValue(field, 'dateRange', rows), '11 days')
})

test('conditional formatting evaluates row and cell rules in priority order', () => {
  const fields = [
    { id: 'name', name: 'Name', type: 'text' },
    { id: 'amt', name: 'Amount', type: 'number' },
    { id: 'due', name: 'Due', type: 'date' }
  ]
  const rules = [
    {
      id: 'r-overdue',
      color: 'red',
      target: 'row',
      filters: [{ id: '1', fieldId: 'due', operator: 'lt', value: 'today' }],
      filterMatch: 'all'
    },
    {
      id: 'r-fallback',
      color: 'blue',
      target: 'row',
      filters: [{ id: '2', fieldId: 'amt', operator: 'gt', value: 100 }],
      filterMatch: 'all'
    },
    {
      id: 'c-high',
      color: 'amber',
      target: 'cell',
      fieldId: 'amt',
      filters: [{ id: '3', fieldId: 'amt', operator: 'gte', value: 500 }],
      filterMatch: 'all'
    },
    {
      // Incomplete rule with no filter value should not fire
      id: 'r-empty',
      color: 'green',
      target: 'row',
      filters: [{ id: '4', fieldId: 'name', operator: 'contains', value: '' }],
      filterMatch: 'all'
    }
  ]

  const overdueBig = { id: '1', createdAt, values: { name: 'A', amt: 600, due: '2026-09-01' } }
  const okSmall = { id: '2', createdAt, values: { name: 'B', amt: 50, due: '2026-09-20' } }

  assert.deepEqual(recordColors(overdueBig, rules, fields, '2026-09-10'), {
    row: 'red',
    cells: { amt: 'amber' }
  })
  assert.deepEqual(recordColors(okSmall, rules, fields, '2026-09-10'), {
    cells: {}
  })
})

// --- 3. Formula field & conditional lookup / rollup -------------------------

test('formula engine evaluates arithmetic, logic, text, date functions, and errors', () => {
  const vals = {
    Price: 20,
    Qty: 3,
    Status: 'Paid',
    Span: '2026-09-01/2026-09-06',
    Title: '  Hello World  '
  }
  const ev = (expr) => evaluateFormula(expr, (name) => vals[name], '2026-09-10')

  assert.equal(ev('{Price} * {Qty} + 5'), 65)
  assert.equal(ev('IF({Status} = "Paid", {Price} * {Qty}, 0)'), 60)
  assert.equal(ev('SWITCH({Status}, "Draft", 0, "Paid", 1, -1)'), 1)
  assert.equal(ev('ROUND(10 / 3, 2)'), 3.33)
  assert.equal(ev('TRIM({Title}) & "!"'), 'Hello World!')
  assert.equal(ev('CONTAINS({Title}, "world")'), true)
  assert.equal(ev('DAYS(DATEEND({Span}), DATESTART({Span}))'), 5)
  assert.equal(ev('DAYS(TODAY(), DATESTART({Span}))'), 9)
  assert.equal(ev('DATEADD("2026-09-01", 7, "days")'), '2026-09-08')
  assert.equal(ev('10 / 0'), '#DIV/0!')
  assert.equal(ev('IFERROR(10 / 0, 0)'), 0)
  assert.equal(ev('UNKNOWN_FN(1)'), '#NAME?')
  assert.equal(ev('1 + (2'), '#SYNTAX!')
})

test('formulas, conditional rollups/lookups, cycles, sorting, and rename propagation work together', () => {
  const itemsTable = {
    id: 'items',
    name: 'Items',
    fields: [
      { id: 'i-name', name: 'Name', type: 'text' },
      { id: 'i-price', name: 'Price', type: 'number' },
      { id: 'i-qty', name: 'Qty', type: 'number' },
      {
        id: 'i-status',
        name: 'Status',
        type: 'select',
        options: {
          choices: [
            { id: 'paid', name: 'Paid', color: 'green' },
            { id: 'draft', name: 'Draft', color: 'gray' }
          ]
        }
      },
      { id: 'i-date', name: 'Date', type: 'date' },
      { id: 'i-line', name: 'Line Total', type: 'formula', formula: '{Price} * {Qty}' },
      { id: 'i-order', name: 'Order', type: 'relation', relation: { tableId: 'orders', multiple: false, inverseFieldId: 'o-items' } }
    ],
    records: [
      { id: 'it1', createdAt, values: { 'i-name': 'Pen', 'i-price': 5, 'i-qty': 4, 'i-status': 'paid', 'i-date': '2026-09-02', 'i-order': ['o1'] } },
      { id: 'it2', createdAt, values: { 'i-name': 'Book', 'i-price': 30, 'i-qty': 2, 'i-status': 'paid', 'i-date': '2026-09-08', 'i-order': ['o1'] } },
      { id: 'it3', createdAt, values: { 'i-name': 'Pen', 'i-price': 100, 'i-qty': 1, 'i-status': 'draft', 'i-date': '2026-09-15', 'i-order': ['o1'] } }
    ],
    views: []
  }

  const ordersTable = {
    id: 'orders',
    name: 'Orders',
    fields: [
      { id: 'o-name', name: 'Name', type: 'text' },
      { id: 'o-items', name: 'Items', type: 'relation', relation: { tableId: 'items', multiple: true, inverseFieldId: 'i-order' } },
      {
        id: 'o-paid-sum',
        name: 'Paid Total',
        type: 'rollup',
        linked: {
          relationFieldId: 'o-items',
          fieldId: 'i-line',
          aggregate: 'sum',
          filters: [{ id: 'lf1', fieldId: 'i-status', operator: 'is', value: 'paid' }],
          filterMatch: 'all'
        }
      },
      {
        id: 'o-paid-names',
        name: 'Paid Items',
        type: 'lookup',
        linked: {
          relationFieldId: 'o-items',
          fieldId: 'i-name',
          filters: [{ id: 'lf2', fieldId: 'i-status', operator: 'is', value: 'paid' }],
          filterMatch: 'all'
        }
      },
      {
        id: 'o-unique-names',
        name: 'Unique Items',
        type: 'rollup',
        linked: { relationFieldId: 'o-items', fieldId: 'i-name', aggregate: 'unique' }
      },
      {
        id: 'o-join-names',
        name: 'All Items',
        type: 'rollup',
        linked: { relationFieldId: 'o-items', fieldId: 'i-name', aggregate: 'join' }
      },
      {
        id: 'o-latest',
        name: 'Latest Paid',
        type: 'rollup',
        linked: {
          relationFieldId: 'o-items',
          fieldId: 'i-date',
          aggregate: 'latest',
          filters: [{ id: 'lf3', fieldId: 'i-status', operator: 'is', value: 'paid' }],
          filterMatch: 'all'
        }
      },
      {
        id: 'o-with-tax',
        name: 'With Tax',
        type: 'formula',
        formula: 'ROUND({Paid Total} * 1.1, 2)'
      },
      { id: 'o-cyc1', name: 'Cyc1', type: 'formula', formula: '{Cyc2} + 1' },
      { id: 'o-cyc2', name: 'Cyc2', type: 'formula', formula: '{Cyc1} + 1' }
    ],
    records: [{ id: 'o1', createdAt, values: { 'o-name': 'Order #1', 'o-items': ['it1', 'it2', 'it3'] } }],
    views: []
  }

  const shown = shownTables([itemsTable, ordersTable], '2026-09-10')
  const order = shown[1].records[0].values
  assert.equal(order['o-paid-sum'], 80) // 5*4 + 30*2, excluding Draft 100*1
  assert.equal(order['o-paid-names'], 'Pen, Book')
  assert.equal(order['o-unique-names'], 2) // Pen, Book (Pen deduplicated)
  assert.equal(order['o-join-names'], 'Pen, Book')
  assert.equal(order['o-latest'], '2026-09-08')
  assert.equal(order['o-with-tax'], 88)
  assert.equal(order['o-cyc1'], '#CYCLE!')
  assert.equal(order['o-cyc2'], '#CYCLE!')

  // Renaming a field rewrites formula references automatically
  assert.equal(renameFormulaFieldRefs('{Price} * {Qty}', 'Price', 'Unit Price'), '{Unit Price} * {Qty}')
  const renamed = changeField(itemsTable, { id: 'i-price', name: 'Unit Price', type: 'number' }, shown).table
  assert.equal(renamed.fields.find((f) => f.id === 'i-line').formula, '{Unit Price} * {Qty}')

  // Validation rejects self-reference and unknown fields
  assert.equal(validateFormula('{Line Total} + 1', itemsTable.fields, 'i-line').valid, false)
  assert.equal(validateFormula('{Missing} + 1', itemsTable.fields).valid, false)

  // Sorting on numeric formula works numerically (not lexicographically: 20 < 100)
  const sorted = applySorts(shown[0].records, [{ fieldId: 'i-line', direction: 'asc' }], itemsTable.fields)
  assert.deepEqual(
    sorted.map((r) => r.values['i-line']),
    [20, 60, 100]
  )
})

test('CLI supports formula fields, number formats, date ranges, and conditional rollups', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crow-roadmap-'))
  try {
    const doc = join(dir, 'shop.crow')
    runCli(
      'create-project',
      doc,
      '--table',
      'Orders',
      '--fields',
      JSON.stringify([{ name: 'Order', type: 'text' }])
    )
    runCli(
      'create-table',
      doc,
      'Lines',
      '--fields',
      JSON.stringify([
        { name: 'Item', type: 'text' },
        { name: 'Price', type: 'number', numberFormat: { style: 'currency', currency: '$', precision: 2 } },
        { name: 'Qty', type: 'number' },
        { name: 'Status', type: 'select', choices: ['Paid', 'Draft'] },
        { name: 'Span', type: 'date', dateRange: true },
        { name: 'Order', type: 'relation', linkTable: 'Orders', multiple: false }
      ])
    )
    runCli('add-field', doc, 'Subtotal', 'formula', '--table', 'Lines', '--formula', '{Price} * {Qty}')
    runCli(
      'add-field',
      doc,
      'Paid Total',
      'rollup',
      '--table',
      'Orders',
      '--through',
      'Lines',
      '--aggregate',
      'sum',
      '--field',
      'Subtotal',
      '--filter',
      JSON.stringify([{ field: 'Status', operator: 'is', value: 'Paid' }])
    )
    runCli(
      'add-field',
      doc,
      'With Tax',
      'formula',
      '--table',
      'Orders',
      '--formula',
      'ROUND({Paid Total} * 1.1, 2)'
    )

    runCli('add-record', doc, JSON.stringify({ Order: 'O-1' }), '--table', 'Orders')
    runCli(
      'add-record',
      doc,
      JSON.stringify([
        { Item: 'A', Price: 10, Qty: 3, Status: 'Paid', Span: '2026-09-01/2026-09-05', Order: 'O-1' },
        { Item: 'B', Price: 50, Qty: 2, Status: 'Draft', Span: '2026-09-10/2026-09-12', Order: 'O-1' }
      ]),
      '--table',
      'Lines'
    )

    const orders = runCli('list-records', doc, '--table', 'Orders')
    assert.equal(orders.records[0].values['Paid Total'], 30)
    assert.equal(orders.records[0].values['With Tax'], 33)

    // Renaming Price rewrites Subtotal formula
    const updatedSchema = runCli('update-field', doc, 'Price', '--table', 'Lines', '--rename', 'Unit Price')
    const subtotalField = updatedSchema.tables[0].fields.find((f) => f.name === 'Subtotal')
    assert.equal(subtotalField.formula, '{Unit Price} * {Qty}')

    const lines = runCli('list-records', doc, '--table', 'Lines')
    assert.equal(lines.records[0].values.Subtotal, 30)
    assert.equal(lines.records[0].values.Span, '2026-09-01/2026-09-05')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// --- 4. Values that used to come out wrong ----------------------------------

const row = (id, values, extra = {}) => ({ id, createdAt, values, ...extra })
const formula = (id, name, expression) => ({ id, name, type: 'formula', formula: expression })
const table = (id, fields, records) => ({ id, name: id, fields, records, views: [] })

test('rounding leaves alone what is already round enough', () => {
  const ev = (expr) => evaluateFormula(expr, () => undefined)
  assert.equal(ev('ROUNDUP(1.1, 2)'), 1.1)
  assert.equal(ev('ROUNDUP(1.101, 2)'), 1.11)
  assert.equal(ev('ROUNDUP(-1.101, 2)'), -1.11)
  assert.equal(ev('ROUNDDOWN(4.35, 2)'), 4.35)
  assert.equal(ev('ROUNDDOWN(0.57, 2)'), 0.57)
  assert.equal(ev('ROUNDDOWN(0.579, 2)'), 0.57)
  assert.equal(ev('ROUND(1.005, 2)'), 1.01)
  assert.equal(ev('ROUND(1250, -2)'), 1300)
})

test('DATEADD stays in the month it lands in and keeps the time', () => {
  const ev = (expr) => evaluateFormula(expr, () => undefined)
  assert.equal(ev('DATEADD("2026-01-31", 1, "month")'), '2026-02-28')
  assert.equal(ev('DATEADD("2026-03-31", -1, "month")'), '2026-02-28')
  assert.equal(ev('DATEADD("2024-02-29", 1, "year")'), '2025-02-28')
  assert.equal(ev('DATEADD("2026-11-15", 3, "months")'), '2027-02-15')
  assert.equal(ev('DATEADD("2026-01-05T09:00", 1, "day")'), '2026-01-06T09:00')
})

test('created and modified times are local in a formula', () => {
  const at = new Date(2026, 11, 25, 0, 30).toISOString()
  const fields = [
    { id: 'c', name: 'Created', type: 'createdTime' },
    formula('day', 'Day', '{Created}'),
    formula('new', 'New', 'IF({Created} >= TODAY(), "new", "old")')
  ]
  const [shown] = shownTables([table('t', fields, [row('r', {}, { createdAt: at })])], '2026-12-25')
  assert.equal(shown.records[0].values.day, '2026-12-25T00:30')
  assert.equal(shown.records[0].values.new, 'new')
})

test('renaming a field rewrites its own references and no others', () => {
  const escaped = renameFormulaFieldRefs('{Size}*2', 'Size', 'Size {cm}')
  assert.equal(escaped, '{Size {cm\\}}*2')
  assert.equal(evaluateFormula(escaped, (name) => (name === 'Size {cm}' ? 4 : undefined)), 8)
  assert.equal(renameFormulaFieldRefs(escaped, 'Size {cm}', 'Size'), '{Size}*2')
  const back = { id: 'b', name: 'a\\b}', type: 'number' }
  assert.equal(validateFormula(formulaFieldRef(back.name), [back]).valid, true)
  // What only looks like a reference is text.
  assert.equal(renameFormulaFieldRefs('"{Size}" & {size}', 'Size', 'W'), '"{Size}" & {W}')

  const fields = [
    { id: 'p1', name: 'Price', type: 'number' },
    { id: 'p2', name: 'price', type: 'number' },
    { id: 'p3', name: 'Price', type: 'number' },
    formula('f', 'F', '{Price} + {price}')
  ]
  const rename = (id) =>
    changeField(table('t', fields, []), { id, name: 'Cost', type: 'number' }, []).table.fields.at(-1).formula
  assert.equal(rename('p1'), '{Cost} + {price}')
  assert.equal(rename('p2'), '{Price} + {Cost}')
  assert.equal(rename('p3'), '{Price} + {price}')
})

/** Projects linked to tasks, both ways. */
function linkedTables(projectFields, taskFields = [], filters, filterMatch) {
  return [
    table(
      'projects',
      [
        { id: 'p-name', name: 'Name', type: 'text' },
        { id: 'p-tasks', name: 'Tasks', type: 'relation', relation: { tableId: 'tasks', multiple: true, inverseFieldId: 't-project' } },
        { id: 'p-open', name: 'Open', type: 'rollup', linked: { relationFieldId: 'p-tasks', aggregate: 'count', filters, filterMatch } },
        ...projectFields
      ],
      [row('p1', { 'p-name': 'Site', 'p-tasks': ['t1', 't2'] })]
    ),
    table(
      'tasks',
      [
        { id: 't-name', name: 'Name', type: 'text' },
        { id: 't-status', name: 'Status', type: 'text' },
        { id: 't-project', name: 'Project', type: 'relation', relation: { tableId: 'projects', multiple: true, inverseFieldId: 'p-tasks' } },
        ...taskFields
      ],
      [
        row('t1', { 't-name': 'A', 't-status': 'Done', 't-project': ['p1'] }),
        row('t2', { 't-name': 'B', 't-status': 'Todo', 't-project': ['p1'] })
      ]
    )
  ]
}
const project1 = (tables) => shownTables(tables, '2026-09-10')[0].records[0].values

test('lookups, rollups and their filters read computed fields of any depth', () => {
  const tables = linkedTables(
    [
      { id: 'look', name: 'Look', type: 'lookup', linked: { relationFieldId: 'p-tasks', fieldId: 't-double' } },
      { id: 'sum', name: 'Sum', type: 'rollup', linked: { relationFieldId: 'p-tasks', fieldId: 't-double', aggregate: 'sum' } },
      formula('p-text', 'Text', '"for " & {Tasks}')
    ],
    [
      { id: 't-count', name: 'Count', type: 'rollup', linked: { relationFieldId: 't-project', aggregate: 'count' } },
      formula('t-double', 'Double', '{Count} * 2')
    ],
    [{ id: 'r', fieldId: 't-count', operator: 'gt', value: 0 }]
  )
  // Tasks go by a formula, too.
  tables[1].fields.unshift(formula('t-title', 'Title', '{Name} & "!"'))
  const values = project1(tables)
  assert.equal(values.look, '2, 2')
  assert.equal(values.sum, 4)
  assert.equal(values['p-open'], 2)
  assert.equal(values['p-text'], 'for A!, B!')
  // The same records come back while nothing in them changes.
  assert.equal(shownTables(tables, '2026-09-10')[0].records[0], shownTables(tables, '2026-09-10')[0].records[0])
})

test('totals run up a tree, and one that goes round in circles says so', () => {
  const tree = (...links) =>
    table(
      'tree',
      [
        { id: 'own', name: 'Own', type: 'number' },
        { id: 'sub', name: 'Sub', type: 'relation', relation: { tableId: 'tree', multiple: true } },
        { id: 'subs', name: 'Subs', type: 'rollup', linked: { relationFieldId: 'sub', fieldId: 'total', aggregate: 'sum' } },
        formula('total', 'Total', '{Own} + {Subs}')
      ],
      links.map((sub, i) => row(`r${i}`, { own: i + 1, sub }))
    )
  const totals = (t) => shownTables([t], '2026-09-10')[0].records.map((r) => r.values.total)
  assert.deepEqual(totals(tree(['r1', 'r2'], [], [])), [6, 2, 3])
  assert.deepEqual(totals(tree(['r1'], ['r0'], [])), ['#CYCLE!', '#CYCLE!', 3])
})

test('an unfinished condition has no say in a lookup or rollup', () => {
  const done = { id: 'a', fieldId: 't-status', operator: 'is', value: 'Done' }
  const blank = { id: 'b', fieldId: 't-name', operator: 'contains' }
  assert.equal(project1(linkedTables([], [], [done, blank], 'any'))['p-open'], 1)
  assert.equal(project1(linkedTables([], [], [done, blank], 'all'))['p-open'], 1)
  assert.equal(project1(linkedTables([], [], [blank], 'any'))['p-open'], 2)
})

test('a rollup filtered by a field that is deleted or changes type goes blank', () => {
  const done = { id: 'a', fieldId: 't-status', operator: 'is', value: 'Done' }
  const source = { id: 'p', name: 'P', createdAt, updatedAt: createdAt, tables: linkedTables([], [], [done]) }
  const after = (fn) => patchTable(source, 'tasks', fn).tables
  assert.equal(project1(source.tables)['p-open'], 1)
  assert.equal(project1(after((t) => deleteField(t, 't-status')))['p-open'], undefined)
  const retype = (type) =>
    after((t) => changeField(t, { id: 't-status', name: 'Status', type }, source.tables).table)
  assert.equal(project1(retype('number'))['p-open'], undefined)
  // Text and urls compare alike, and a new name is still the same field.
  assert.equal(project1(retype('url'))['p-open'], 1)
  assert.equal(project1(after((t) => deleteField(t, 't-name')))['p-open'], 1)
})

test('the filter editor offers exactly the operators the filters know', () => {
  const rollups = ['count', 'join', 'latest'].map((aggregate) => ({ type: 'rollup', linked: { aggregate } }))
  for (const field of [...FIELD_TYPES.map(({ type }) => ({ type })), ...rollups]) {
    const offered = operatorsFor(field)
    assert.deepEqual(offered.map((op) => op.value).sort(), [...filterOperatorsFor(field)].sort(), field.type)
    for (const op of offered) assert.equal(operatorNeedsValue(field, op.value), op.needsValue)
  }
})

test('the title field changes without moving a column in any view', () => {
  const view = (id, config) => ({ id, name: id, type: 'table', config })
  const source = {
    ...table('t', ['id', 'name', 'x'].map((id) => ({ id, name: id, type: 'text' })), []),
    views: [view('v1', {}), view('v2', { fieldOrder: ['x', 'id', 'name'] })]
  }
  const next = ops.setTitleField(source, 'name')
  assert.equal(next.fields[0].id, 'name')
  const orders = next.views.map((v) => orderedFields(next.fields, v.config.fieldOrder).map((f) => f.id))
  assert.deepEqual(orders, [['id', 'name', 'x'], ['x', 'id', 'name']])
  assert.equal(ops.setTitleField(next, 'name'), next)
})
