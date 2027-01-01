import type {
  ChoiceColor,
  ColorRule,
  Field,
  RecordRow,
  SelectChoice,
  Table
} from '@shared/types'
import {
  compileFilters,
  matchesCompiledFilters,
  type CompiledFilters
} from '@shared/filterRecords'
import { localToday } from '@shared/relativeDates'
import { textCollator, textOfCell } from '@shared/viewRecords'
import { cellValue, displayValue } from './fields'

export { applyFilters, applySorts } from '@shared/viewRecords'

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
