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
import {
  compileFilters,
  matchesCompiledFilters,
  rollupResultKind,
  type CompiledFilters
} from '@shared/filterRecords'
import { localToday } from '@shared/relativeDates'
import { cellValue, displayValue, isEmptyValue } from './fields'

const textCollator = new Intl.Collator(undefined)

const textOfCell = (field: Field, record: RecordRow, all: Table[]): string =>
  displayValue(field, cellValue(field, record), all)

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
  const compiled = compileFilters(filters, fields, match, today)
  if (compiled.rules.length === 0) return records
  const result: RecordRow[] = []
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (matchesCompiledFilters(record, compiled, tables, textOfCell)) {
      result.push(record)
    }
  }
  return result
}

export interface RecordColors {
  row?: ChoiceColor
  cells: Record<string, ChoiceColor>
}

const EMPTY_RECORD_COLORS: RecordColors = { cells: {} }

interface CompiledColorRule {
  target: ColorRule['target']
  fieldId?: string
  color: ChoiceColor
  compiled: CompiledFilters
}

interface ColorRulesCacheEntry {
  fields: Field[]
  today: string
  rules: CompiledColorRule[]
}

const compiledColorRulesCache = new WeakMap<ColorRule[], ColorRulesCacheEntry>()

function getCompiledColorRules(
  colorRules: ColorRule[],
  fields: Field[],
  today: string
): CompiledColorRule[] {
  const cached = compiledColorRulesCache.get(colorRules)
  if (cached && cached.fields === fields && cached.today === today) {
    return cached.rules
  }
  const rules: CompiledColorRule[] = []
  for (let i = 0; i < colorRules.length; i++) {
    const rule = colorRules[i]
    if (rule.target === 'cell' && !rule.fieldId) continue
    const compiled = compileFilters(rule.filters, fields, rule.filterMatch, today)
    if (compiled.rules.length === 0) continue
    rules.push({
      target: rule.target,
      fieldId: rule.fieldId,
      color: rule.color,
      compiled
    })
  }
  compiledColorRulesCache.set(colorRules, { fields, today, rules })
  return rules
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
  if (!colorRules || colorRules.length === 0) return EMPTY_RECORD_COLORS
  const compiled = getCompiledColorRules(colorRules, fields, today)
  if (compiled.length === 0) return EMPTY_RECORD_COLORS

  let row: ChoiceColor | undefined
  let cells: Record<string, ChoiceColor> | undefined

  for (let i = 0; i < compiled.length; i++) {
    const rule = compiled[i]
    if (rule.target === 'row' && row !== undefined) continue
    if (rule.target === 'cell' && cells && rule.fieldId && cells[rule.fieldId] !== undefined) {
      continue
    }
    if (!matchesCompiledFilters(record, rule.compiled, tables, textOfCell)) continue
    if (rule.target === 'row') {
      row = rule.color
    } else if (rule.fieldId) {
      if (!cells) cells = {}
      cells[rule.fieldId] = rule.color
    }
  }
  if (row === undefined && cells === undefined) return EMPTY_RECORD_COLORS
  return { row, cells: cells ?? {} }
}

type SortKeyKind = 'number' | 'string' | 'formula' | 'checkbox' | 'select' | 'iso'

interface PreparedSort {
  field: Field
  direction: 1 | -1
  kind: SortKeyKind
  choiceIndex?: Map<string, number>
}

function prepareSort(sort: SortRule, field: Field): PreparedSort {
  const direction = sort.direction === 'asc' ? 1 : -1
  switch (field.type) {
    case 'number':
    case 'rating':
      return { field, direction, kind: 'number' }
    case 'rollup':
      return {
        field,
        direction,
        kind: rollupResultKind(field) === 'number' ? 'number' : 'string'
      }
    case 'formula':
      return { field, direction, kind: 'formula' }
    case 'checkbox':
      return { field, direction, kind: 'checkbox' }
    case 'date':
    case 'createdTime':
    case 'lastModifiedTime':
      return { field, direction, kind: 'iso' }
    case 'select': {
      const choiceIndex = new Map<string, number>()
      const choices = field.options?.choices ?? []
      for (let i = 0; i < choices.length; i++) choiceIndex.set(choices[i].id, i)
      return { field, direction, kind: 'select', choiceIndex }
    }
    default:
      return { field, direction, kind: 'string' }
  }
}

/** Extracts a record's sort key once (Schwartzian transform) so sorting N
 *  records computes display values, relation labels, and choice indices O(N)
 *  times instead of O(N log N) times. `null` denotes an empty cell, which
 *  always sinks to the bottom regardless of sort direction. */
function extractSortKey(
  record: RecordRow,
  prep: PreparedSort,
  tables: Table[]
): number | string | null {
  const field = prep.field
  const v = cellValue(field, record)
  if (isEmptyValue(field, v)) return null
  switch (prep.kind) {
    case 'number':
      return v as number
    case 'checkbox':
      return v === true ? 0 : 1
    case 'select':
      return prep.choiceIndex!.get(v as string) ?? -1
    case 'iso':
      return String(v)
    case 'formula':
      return typeof v === 'number' ? v : displayValue(field, v, tables)
    case 'string':
      return field.type === 'rollup' ? String(v) : displayValue(field, v, tables)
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
  if (sorts.length === 0 || records.length <= 1) return records
  const byId = new Map<string, Field>()
  for (let i = 0; i < fields.length; i++) byId.set(fields[i].id, fields[i])

  const prepared: PreparedSort[] = []
  for (let i = 0; i < sorts.length; i++) {
    const field = byId.get(sorts[i].fieldId)
    if (field) prepared.push(prepareSort(sorts[i], field))
  }
  if (prepared.length === 0) return records

  const len = records.length
  const indices = new Array<number>(len)
  for (let i = 0; i < len; i++) indices[i] = i

  if (prepared.length === 1) {
    const p = prepared[0]
    const keys = new Array<number | string | null>(len)
    for (let i = 0; i < len; i++) keys[i] = extractSortKey(records[i], p, tables)
    const dir = p.direction
    const kind = p.kind
    indices.sort((ia, ib) => {
      const ka = keys[ia]
      const kb = keys[ib]
      if (ka === null) return kb === null ? 0 : 1
      if (kb === null) return -1
      let cmp: number
      if (typeof ka === 'number' && typeof kb === 'number') {
        cmp = ka - kb
      } else if (kind === 'iso') {
        cmp = ka < kb ? -1 : ka > kb ? 1 : 0
      } else {
        cmp = textCollator.compare(String(ka), String(kb))
      }
      return cmp * dir
    })
  } else {
    const sortCount = prepared.length
    const keyColumns = new Array<(number | string | null)[]>(sortCount)
    for (let s = 0; s < sortCount; s++) {
      const p = prepared[s]
      const col = new Array<number | string | null>(len)
      for (let i = 0; i < len; i++) col[i] = extractSortKey(records[i], p, tables)
      keyColumns[s] = col
    }
    indices.sort((ia, ib) => {
      for (let s = 0; s < sortCount; s++) {
        const col = keyColumns[s]
        const ka = col[ia]
        const kb = col[ib]
        if (ka === null && kb === null) continue
        if (ka === null) return 1
        if (kb === null) return -1
        const p = prepared[s]
        let cmp: number
        if (typeof ka === 'number' && typeof kb === 'number') {
          cmp = ka - kb
        } else if (p.kind === 'iso') {
          cmp = ka < kb ? -1 : ka > kb ? 1 : 0
        } else {
          cmp = textCollator.compare(String(ka), String(kb))
        }
        if (cmp !== 0) return cmp * p.direction
      }
      return 0
    })
  }

  const out = new Array<RecordRow>(len)
  for (let i = 0; i < len; i++) out[i] = records[indices[i]]
  return out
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
    const groups: RecordGroup[] = new Array(choices.length)
    const byKey = new Map<string, RecordGroup>()
    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i]
      const group: RecordGroup = { key: choice.id, label: choice.name, choice, records: [] }
      groups[i] = group
      byKey.set(choice.id, group)
    }
    const uncategorized: RecordGroup = { key: UNCATEGORIZED, label: 'Uncategorized', records: [] }
    for (let i = 0; i < records.length; i++) {
      const record = records[i]
      const val = cellValue(field, record)
      const group = typeof val === 'string' ? byKey.get(val) : undefined
      if (group) group.records.push(record)
      else uncategorized.records.push(record)
    }
    return [...groups, uncategorized]
  }

  if (field.type === 'checkbox') {
    const checked: RecordGroup = { key: 'checked', label: 'Checked', records: [] }
    const unchecked: RecordGroup = { key: 'unchecked', label: 'Unchecked', records: [] }
    for (let i = 0; i < records.length; i++) {
      const record = records[i]
      ;(cellValue(field, record) === true ? checked : unchecked).records.push(record)
    }
    return [checked, unchecked]
  }

  const buckets = new Map<string, RecordGroup>()
  const empty: RecordGroup = { key: UNCATEGORIZED, label: 'Empty', records: [] }
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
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
  const sorted = [...buckets.values()].sort((a, b) => textCollator.compare(a.label, b.label))
  return empty.records.length > 0 ? [...sorted, empty] : sorted
}
