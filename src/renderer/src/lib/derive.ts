import type {
  ChoiceColor,
  ColorRule,
  Field,
  FilterMatch,
  FilterRule,
  RecordRow,
  SelectChoice,
  SortRule,
  Table
} from '@shared/types'
import { hasFilterValue, matchesFilterRule, rollupResultKind } from '@shared/filterRecords'
import { localToday } from '@shared/relativeDates'
import {
  cellValue,
  choiceById,
  displayValue,
  isEmptyValue,
  operatorsFor
} from './fields'

function fieldMap(fields: Field[]): Map<string, Field> {
  return new Map(fields.map((f) => [f.id, f]))
}

/** `today` is what relative dates are counted from. A caller that holds on to
 *  the result should pass useToday()'s, so as to filter again tomorrow. */
export function applyFilters(
  records: RecordRow[],
  filters: FilterRule[],
  fields: Field[],
  match: FilterMatch = 'all',
  today: string = localToday(),
  tables: Table[] = []
): RecordRow[] {
  if (filters.length === 0) return records
  const byId = fieldMap(fields)
  const valid = filters.filter((rule) => {
    const field = byId.get(rule.fieldId)
    if (!field) return false
    const operator = operatorsFor(field).find((op) => op.value === rule.operator)
    if (!operator) return false
    return !operator.needsValue || hasFilterValue(rule)
  })
  if (valid.length === 0) return records
  const textOf = (field: Field, record: RecordRow, all: Table[]): string =>
    displayValue(field, cellValue(field, record), all)
  const recordMatches = (record: RecordRow): boolean => {
    const test = (rule: FilterRule): boolean =>
      matchesFilterRule(record, rule, byId.get(rule.fieldId)!, today, tables, textOf)
    return match === 'any' ? valid.some(test) : valid.every(test)
  }
  return records.filter(recordMatches)
}

export interface RecordColors {
  row?: ChoiceColor
  cells: Record<string, ChoiceColor>
}

/** Evaluates a view's conditional formatting rules for one record. First
 *  matching rule wins for the row and for each individual cell. Rules with no
 *  valid active filter conditions never fire so a freshly added empty rule
 *  doesn't paint the entire table immediately. */
export function recordColors(
  record: RecordRow,
  colorRules: ColorRule[] | undefined,
  fields: Field[],
  today: string = localToday(),
  tables: Table[] = []
): RecordColors {
  const result: RecordColors = { cells: {} }
  if (!colorRules || colorRules.length === 0) return result
  const byId = fieldMap(fields)
  const textOf = (field: Field, rec: RecordRow, all: Table[]): string =>
    displayValue(field, cellValue(field, rec), all)

  for (const rule of colorRules) {
    if (rule.target === 'row' && result.row) continue
    if (rule.target === 'cell' && (!rule.fieldId || result.cells[rule.fieldId])) continue
    const valid = rule.filters.filter((f) => {
      const field = byId.get(f.fieldId)
      if (!field) return false
      const op = operatorsFor(field).find((o) => o.value === f.operator)
      if (!op) return false
      return !op.needsValue || hasFilterValue(f)
    })
    if (valid.length === 0) continue
    const test = (f: FilterRule): boolean =>
      matchesFilterRule(record, f, byId.get(f.fieldId)!, today, tables, textOf)
    const matched = rule.filterMatch === 'any' ? valid.some(test) : valid.every(test)
    if (!matched) continue
    if (rule.target === 'row') result.row = rule.color
    else if (rule.fieldId) result.cells[rule.fieldId] = rule.color
  }
  return result
}

function compareValues(a: RecordRow, b: RecordRow, field: Field, tables: Table[]): number {
  const va = cellValue(field, a)
  const vb = cellValue(field, b)
  const emptyA = isEmptyValue(field, va)
  const emptyB = isEmptyValue(field, vb)
  if (emptyA && emptyB) return 0
  if (emptyA) return 1 // empties always sink to the bottom
  if (emptyB) return -1

  switch (field.type) {
    case 'number':
    case 'rating':
      return (va as number) - (vb as number)
    case 'rollup': {
      const kind = rollupResultKind(field)
      if (kind === 'number') return (va as number) - (vb as number)
      return String(va).localeCompare(String(vb))
    }
    case 'formula':
      if (typeof va === 'number' && typeof vb === 'number') return va - vb
      return displayValue(field, va, tables).localeCompare(displayValue(field, vb, tables))
    case 'checkbox':
      return (va === true ? 0 : 1) - (vb === true ? 0 : 1)
    // Both forms sort chronologically as plain strings: `date` cells are
    // ISO-shaped local values (including `start/end` ranges), timestamps are
    // ISO instants in UTC.
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return String(va).localeCompare(String(vb))
    case 'select': {
      const choices = field.options?.choices ?? []
      const ia = choices.findIndex((c) => c.id === va)
      const ib = choices.findIndex((c) => c.id === vb)
      return ia - ib
    }
    default:
      return displayValue(field, va, tables).localeCompare(displayValue(field, vb, tables))
  }
}

/** `tables` is only read to sort/group by a relation field, whose text lives
 *  in another table; omitting it just makes those rows compare as equal. */
export function applySorts(
  records: RecordRow[],
  sorts: SortRule[],
  fields: Field[],
  tables: Table[] = []
): RecordRow[] {
  if (sorts.length === 0) return records
  const byId = fieldMap(fields)
  const valid = sorts.filter((s) => byId.has(s.fieldId))
  if (valid.length === 0) return records
  return [...records].sort((a, b) => {
    for (const sort of valid) {
      const field = byId.get(sort.fieldId)!
      const cmp = compareValues(a, b, field, tables)
      if (cmp !== 0) return sort.direction === 'asc' ? cmp : -cmp
    }
    return 0
  })
}

export interface RecordGroup {
  key: string
  label: string
  choice?: SelectChoice
  records: RecordRow[]
}

export const UNCATEGORIZED = '__uncategorized__'

/**
 * Buckets records by a field. Select fields produce one group per choice (in
 * choice order, kept even when empty — kanban wants stable columns) plus an
 * "Uncategorized" bucket. Other types bucket by display value.
 */
export function groupRecords(
  records: RecordRow[],
  field: Field,
  tables: Table[] = []
): RecordGroup[] {
  if (field.type === 'select') {
    const choices = field.options?.choices ?? []
    const groups: RecordGroup[] = choices.map((choice) => ({
      key: choice.id,
      label: choice.name,
      choice,
      records: []
    }))
    const uncategorized: RecordGroup = { key: UNCATEGORIZED, label: 'Uncategorized', records: [] }
    for (const record of records) {
      const choice = choiceById(field, cellValue(field, record))
      if (choice) groups.find((g) => g.key === choice.id)!.records.push(record)
      else uncategorized.records.push(record)
    }
    return [...groups, uncategorized]
  }

  if (field.type === 'checkbox') {
    const checked: RecordGroup = { key: 'checked', label: 'Checked', records: [] }
    const unchecked: RecordGroup = { key: 'unchecked', label: 'Unchecked', records: [] }
    for (const record of records) {
      ;(cellValue(field, record) === true ? checked : unchecked).records.push(record)
    }
    return [checked, unchecked]
  }

  const buckets = new Map<string, RecordGroup>()
  const empty: RecordGroup = { key: UNCATEGORIZED, label: 'Empty', records: [] }
  for (const record of records) {
    const text = displayValue(field, cellValue(field, record), tables)
    if (text === '') {
      empty.records.push(record)
      continue
    }
    let group = buckets.get(text)
    if (!group) {
      group = { key: text, label: text, records: [] }
      buckets.set(text, group)
    }
    group.records.push(record)
  }
  const sorted = [...buckets.values()].sort((a, b) => a.label.localeCompare(b.label))
  return empty.records.length > 0 ? [...sorted, empty] : sorted
}
